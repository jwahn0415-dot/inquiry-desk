#!/usr/bin/env node
/**
 * 자동 검증 루프의 "검증" 단계.
 *
 *   1) .env.local 을 읽고
 *   2) 텔레그램 API 를 흉내내는 목(mock) 서버를 띄우고
 *   3) 프로덕션 빌드 서버를 띄우고
 *   4) 문의폼 / AI 상담 / 텔레그램 / Supabase 저장을 실제 HTTP 로 통과시킨 뒤
 *   5) Supabase REST 로 "정말 행이 들어갔는지" 확인하고
 *   6) 남긴 테스트 데이터를 지우고 리포트를 떨어뜨립니다.
 *
 * 사용법:
 *   node scripts/verify.mjs              # 빌드 + 서버 기동까지 알아서
 *   node scripts/verify.mjs --base <url> # 이미 떠 있는 서버(배포본 포함)를 검사
 *
 * 실패가 하나라도 있으면 exit code 1 로 끝나므로 루프에서 바로 쓸 수 있습니다.
 */

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = path.resolve(import.meta.dirname, '..');
const APP_PORT = Number(process.env.VERIFY_PORT ?? 3123);
const TELEGRAM_MOCK_PORT = Number(process.env.VERIFY_TELEGRAM_PORT ?? 3124);
const SERVER_BOOT_TIMEOUT_MS = 90_000;

const args = process.argv.slice(2);
const baseFlagIndex = args.indexOf('--base');
const EXTERNAL_BASE = baseFlagIndex >= 0 ? args[baseFlagIndex + 1] : null;
const SKIP_BUILD = args.includes('--no-build') || Boolean(EXTERNAL_BASE);

// --------------------------------------------------------------------------
// 리포트
// --------------------------------------------------------------------------

const results = [];
let currentStep = null;

function pass(name, detail = '') {
  results.push({ name, ok: true, detail });
  console.log(`  [32mPASS[0m  ${name}${detail ? ` — ${detail}` : ''}`);
}

function fail(name, detail) {
  results.push({ name, ok: false, detail });
  console.log(`  [31mFAIL[0m  ${name} — ${detail}`);
}

async function step(name, fn) {
  currentStep = name;
  try {
    const detail = await fn();
    pass(name, typeof detail === 'string' ? detail : '');
    return true;
  } catch (err) {
    fail(name, err instanceof Error ? err.message : String(err));
    return false;
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// --------------------------------------------------------------------------
// env
// --------------------------------------------------------------------------

async function loadEnvLocal() {
  const file = path.join(ROOT, '.env.local');
  if (!existsSync(file)) return {};
  const text = await readFile(file, 'utf8');
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return env;
}

// --------------------------------------------------------------------------
// 쿠키 보관 (문의자 구분이 쿠키 기반이므로 반드시 유지해야 합니다)
// --------------------------------------------------------------------------

class CookieJar {
  constructor() {
    this.cookies = new Map();
  }

  absorb(response) {
    const raw =
      typeof response.headers.getSetCookie === 'function'
        ? response.headers.getSetCookie()
        : [response.headers.get('set-cookie')].filter(Boolean);
    for (const entry of raw) {
      const [pair] = String(entry).split(';');
      const eq = pair.indexOf('=');
      if (eq < 0) continue;
      this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }

  header() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  get(name) {
    return this.cookies.get(name) ?? null;
  }
}

async function request(jar, url, init = {}) {
  const headers = new Headers(init.headers ?? {});
  const cookie = jar.header();
  if (cookie) headers.set('cookie', cookie);
  const res = await fetch(url, { ...init, headers, redirect: 'manual' });
  jar.absorb(res);
  return res;
}

// --------------------------------------------------------------------------
// 텔레그램 목 서버
// --------------------------------------------------------------------------

function startTelegramMock() {
  const received = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      let parsed = null;
      try {
        parsed = JSON.parse(body);
      } catch {
        parsed = { _unparsed: body };
      }
      received.push({ url: req.url, body: parsed });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: { message_id: received.length } }));
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(TELEGRAM_MOCK_PORT, '127.0.0.1', () =>
      resolve({
        received,
        close: () => new Promise((r) => server.close(() => r())),
      }),
    );
  });
}

// --------------------------------------------------------------------------
// 앱 서버
// --------------------------------------------------------------------------

function runNext(subcommand, env, { inherit = false } = {}) {
  return spawn(
    process.execPath,
    [path.join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next'), subcommand],
    {
      cwd: ROOT,
      env,
      stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    },
  );
}

async function waitForServer(base, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'no attempt';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base}/api/health`, {
        signal: AbortSignal.timeout(5000),
      });
      // 503(DB 미설정)도 "서버는 떴다" 는 뜻이므로 통과시킵니다.
      if (res.status === 200 || res.status === 503) return;
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  throw new Error(`서버가 ${timeoutMs}ms 안에 뜨지 않았습니다 (마지막 오류: ${lastError})`);
}

// --------------------------------------------------------------------------
// Supabase REST 직접 조회 (앱을 믿지 않고 DB 를 직접 확인)
// --------------------------------------------------------------------------

/** PostgREST 필터 값 인코딩. 특히 '+' 는 인코딩하지 않으면 공백이 된다. */
function enc(value) {
  return encodeURIComponent(value);
}

function makeDb(url, key) {
  const base = `${url.replace(/\/$/, '')}/rest/v1`;
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
  };

  return {
    async select(table, query) {
      const res = await fetch(`${base}/${table}?${query}`, { headers });
      if (!res.ok) {
        throw new Error(`Supabase 조회 실패 (${table}): HTTP ${res.status} ${await res.text()}`);
      }
      return res.json();
    },
    async remove(table, query) {
      const res = await fetch(`${base}/${table}?${query}`, {
        method: 'DELETE',
        headers,
      });
      if (!res.ok) {
        throw new Error(`Supabase 삭제 실패 (${table}): HTTP ${res.status} ${await res.text()}`);
      }
    },
  };
}

// --------------------------------------------------------------------------
// main
// --------------------------------------------------------------------------

async function main() {
  const fileEnv = await loadEnvLocal();
  const supabaseUrl = process.env.SUPABASE_URL ?? fileEnv.SUPABASE_URL ?? '';
  const supabaseKey = process.env.SUPABASE_SECRET_KEY ?? fileEnv.SUPABASE_SECRET_KEY ?? '';

  const stamp = Date.now();
  const testEmail = `verify+${stamp}@inquiry-desk.test`;
  const testName = `검증봇 ${stamp}`;

  console.log('\n=== inquiry-desk 검증 ===');
  console.log(`대상        : ${EXTERNAL_BASE ?? `http://127.0.0.1:${APP_PORT}`}`);
  console.log(`Supabase    : ${supabaseUrl ? 'URL 있음' : '미설정'} / ${supabaseKey ? 'KEY 있음' : 'KEY 미설정'}`);
  console.log(`테스트 식별 : ${testEmail}\n`);

  if (!supabaseUrl || !supabaseKey) {
    fail(
      'Supabase 자격 증명',
      '.env.local 에 SUPABASE_URL / SUPABASE_SECRET_KEY 가 필요합니다.',
    );
    await report();
    process.exit(1);
  }

  const db = makeDb(supabaseUrl, supabaseKey);

  // --- 빌드 ---------------------------------------------------------------
  if (!SKIP_BUILD) {
    const buildOk = await step('프로덕션 빌드', async () => {
      const proc = runNext('build', { ...process.env, ...fileEnv }, { inherit: false });
      let out = '';
      proc.stdout?.on('data', (d) => {
        out += d;
      });
      proc.stderr?.on('data', (d) => {
        out += d;
      });
      const code = await new Promise((resolve) => proc.on('close', resolve));
      if (code !== 0) {
        const tail = out.split('\n').slice(-25).join('\n');
        throw new Error(`next build 실패 (exit ${code})\n${tail}`);
      }
      return 'next build 성공';
    });
    if (!buildOk) {
      await report();
      process.exit(1);
    }
  }

  // --- 목 서버 + 앱 서버 --------------------------------------------------
  let telegram = null;
  let server = null;
  let base = EXTERNAL_BASE;

  // 정리는 중간에 실패해도 반드시 돌아야 하므로 바깥 스코프에 둡니다.
  const jar = new CookieJar();

  // 배포본 검사(--base)에서는 목 서버를 끼울 수 없으므로, 대상 서버가
  // 텔레그램을 실제로 쏠 수 있는 상태인지 헬스체크로 받아 둡니다.
  let remoteTelegramConfigured = false;

  /**
   * 이 실행이 DB 에 남긴 것을 전부 지웁니다. id 를 못 받은 채 실패해도
   * 테스트용 이메일과 방문자 키로 찾아낼 수 있어야 고아 행이 남지 않습니다.
   */
  async function purgeTestData() {
    const visitorKey = jar.get('idq_visitor');
    // 값은 반드시 인코딩할 것. 테스트 이메일의 '+' 가 쿼리스트링에서는
    // 공백으로 풀려서, 인코딩하지 않으면 아무것도 지우지 못한다.
    await db.remove('inquiries', `email=eq.${enc(testEmail)}`);
    await db.remove('chat_sessions', `email=eq.${enc(testEmail)}`);
    if (visitorKey) await db.remove('chat_sessions', `visitor_key=eq.${enc(visitorKey)}`);
  }

  try {
    if (!EXTERNAL_BASE) {
      telegram = await startTelegramMock();
      base = `http://127.0.0.1:${APP_PORT}`;

      server = runNext('start', {
        ...process.env,
        ...fileEnv,
        NODE_ENV: 'production',
        PORT: String(APP_PORT),
        HOSTNAME: '127.0.0.1',
        // 실제 텔레그램 코드 경로를 타면서 목 서버로 보냅니다.
        TELEGRAM_BOT_TOKEN: 'verify-token',
        TELEGRAM_CHAT_ID: '12345',
        TELEGRAM_API_BASE: `http://127.0.0.1:${TELEGRAM_MOCK_PORT}`,
      });

      let serverLog = '';
      server.stdout?.on('data', (d) => {
        serverLog += d;
      });
      server.stderr?.on('data', (d) => {
        serverLog += d;
      });

      const booted = await step('서버 기동', async () => {
        await waitForServer(base, SERVER_BOOT_TIMEOUT_MS);
        return `${base} 응답 확인`;
      });

      if (!booted) {
        console.log('\n--- 서버 로그 ---\n' + serverLog.split('\n').slice(-30).join('\n'));
        throw new Error('server-boot-failed');
      }
    }

    // --- 1. 헬스체크 ------------------------------------------------------
    await step('헬스체크 /api/health', async () => {
      const res = await request(jar, `${base}/api/health`);
      const body = await res.json();
      assert(res.status === 200, `HTTP ${res.status} / ${JSON.stringify(body)}`);
      assert(body.checks?.database === 'ok', `DB 상태: ${body.checks?.database}`);
      remoteTelegramConfigured = body.checks.telegram === 'configured';
      return `DB ok, AI=${body.checks.ai}, 텔레그램=${body.checks.telegram}`;
    });

    // --- 2. 홈페이지 렌더 -------------------------------------------------
    await step('홈페이지 렌더', async () => {
      const res = await request(jar, base);
      const html = await res.text();
      assert(res.status === 200, `HTTP ${res.status}`);
      assert(html.includes('inquiry-form') || html.includes('문의 보내기'), '문의폼이 렌더되지 않았습니다.');
      assert(html.includes('chat-input') || html.includes('AI 상담'), '상담 위젯이 렌더되지 않았습니다.');
      return `${html.length.toLocaleString()} bytes`;
    });

    // --- 3. 입력 검증 ------------------------------------------------------
    await step('문의폼 입력 검증(422)', async () => {
      const res = await request(jar, `${base}/api/inquiries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '', email: 'not-an-email', message: '짧음' }),
      });
      const body = await res.json();
      assert(res.status === 422, `HTTP ${res.status} 예상 422`);
      assert(body.fields?.name, 'name 오류 메시지 없음');
      assert(body.fields?.email, 'email 오류 메시지 없음');
      assert(body.fields?.message, 'message 오류 메시지 없음');
      return '이름/이메일/내용 모두 거부됨';
    });

    // --- 4. AI 상담 1번째 --------------------------------------------------
    let sessionId = null;
    await step('AI 상담 첫 질문', async () => {
      const res = await request(jar, `${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: '답변은 얼마나 걸리나요?' }),
      });
      // 본문은 한 번만 읽을 수 있으므로, assert 메시지 안에서 읽지 말 것.
      const text = await res.text();
      assert(res.status === 200, `HTTP ${res.status} / ${text.slice(0, 300)}`);
      assert(text.trim().length > 0, '응답 본문이 비어 있습니다.');
      sessionId = res.headers.get('x-chat-session');
      assert(sessionId, 'X-Chat-Session 헤더가 없습니다.');
      return `${text.trim().length}자 수신, model=${res.headers.get('x-chat-model')}`;
    });

    await step('방문자 쿠키 발급', async () => {
      const visitor = jar.get('idq_visitor');
      assert(visitor, 'idq_visitor 쿠키가 설정되지 않았습니다.');
      return visitor.slice(0, 8) + '…';
    });

    // --- 5. AI 상담 2번째: 같은 세션으로 묶이는지 --------------------------
    await step('AI 상담 두 번째 질문이 같은 세션에 쌓임', async () => {
      const res = await request(jar, `${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: '견적은 어떻게 요청하나요?' }),
      });
      assert(res.status === 200, `HTTP ${res.status}`);
      await res.text();
      const again = res.headers.get('x-chat-session');
      assert(again === sessionId, `세션이 갈렸습니다: ${sessionId} → ${again}`);
      return `세션 유지 ${sessionId.slice(0, 8)}…`;
    });

    // --- 6. 대화가 문의자별로 DB 에 저장되었는지 --------------------------
    await step('Supabase 에 대화 저장 확인', async () => {
      const messages = await db.select(
        'chat_messages',
        `session_id=eq.${sessionId}&select=role,content,model,latency_ms,error&order=id.asc`,
      );
      const users = messages.filter((m) => m.role === 'user');
      const bots = messages.filter((m) => m.role === 'assistant');
      assert(users.length === 2, `질문 2개 예상, 실제 ${users.length}개`);
      assert(bots.length === 2, `응답 2개 예상, 실제 ${bots.length}개`);
      assert(
        bots.every((m) => m.content.trim().length > 0),
        '빈 응답이 저장되었습니다.',
      );
      const failedRows = bots.filter((m) => m.error);
      assert(
        failedRows.length === 0,
        `응답에 오류가 기록됨: ${failedRows.map((r) => r.error).join(' | ')}`,
      );
      return `질문 ${users.length} / 응답 ${bots.length}, model=${bots[0].model}`;
    });

    await step('세션 집계 갱신(trigger)', async () => {
      const [session] = await db.select(
        'chat_sessions',
        `id=eq.${sessionId}&select=message_count,last_message_at,visitor_key`,
      );
      assert(session, '세션 행을 찾을 수 없습니다.');
      assert(
        session.message_count === 4,
        `message_count 4 예상, 실제 ${session.message_count}`,
      );
      return `message_count=${session.message_count}`;
    });

    // --- 7. 문의폼 제출 ---------------------------------------------------
    let inquiryId = null;
    await step('문의폼 제출(201)', async () => {
      const res = await request(jar, `${base}/api/inquiries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: testName,
          email: testEmail,
          phone: '010-0000-0000',
          company: '검증 주식회사',
          category: '견적 요청',
          message: '자동 검증 스크립트가 보낸 문의입니다. 이 행은 검증 후 삭제됩니다.',
        }),
      });
      const body = await res.json();
      assert(res.status === 201, `HTTP ${res.status} / ${JSON.stringify(body)}`);
      assert(body.ok === true, `ok=false: ${JSON.stringify(body)}`);
      inquiryId = body.id;
      assert(inquiryId, '접수번호(id)가 없습니다.');
      return `id=${inquiryId.slice(0, 8)}…, telegram=${body.telegram}`;
    });

    // --- 8. DB 저장 확인 + 상담 세션 연결 ---------------------------------
    await step('Supabase 에 문의 저장 + 상담 세션 연결', async () => {
      const [row] = await db.select(
        'inquiries',
        `id=eq.${inquiryId}&select=name,email,phone,company,category,message,chat_session_id,visitor_key,telegram_status,telegram_error,status`,
      );
      assert(row, '문의 행을 찾을 수 없습니다.');
      assert(row.email === testEmail, `이메일 불일치: ${row.email}`);
      assert(row.name === testName, `이름 불일치: ${row.name}`);
      assert(row.category === '견적 요청', `유형 불일치: ${row.category}`);
      assert(row.status === 'new', `초기 상태 불일치: ${row.status}`);
      assert(
        row.chat_session_id === sessionId,
        `상담 세션이 연결되지 않았습니다: ${row.chat_session_id}`,
      );
      return `세션 ${String(row.chat_session_id).slice(0, 8)}… 와 연결됨`;
    });

    // --- 9. 텔레그램 ------------------------------------------------------
    if (telegram) {
      await step('텔레그램 알림 발송', async () => {
        const sent = telegram.received.filter((r) => r.url.includes('/sendMessage'));
        assert(sent.length === 1, `sendMessage 1회 예상, 실제 ${sent.length}회`);
        const payload = sent[0].body;
        assert(payload.chat_id === '12345', `chat_id 불일치: ${payload.chat_id}`);
        assert(payload.parse_mode === 'HTML', `parse_mode 불일치: ${payload.parse_mode}`);
        assert(
          String(payload.text).includes(testName),
          '알림 본문에 문의자 이름이 없습니다.',
        );
        assert(
          String(payload.text).includes(testEmail),
          '알림 본문에 이메일이 없습니다.',
        );
        assert(
          String(payload.text).includes('이전 AI 상담'),
          '알림 본문에 이전 상담 안내가 없습니다.',
        );
        return `${String(payload.text).length}자 전송`;
      });

      await step('텔레그램 전송 결과가 DB 에 기록', async () => {
        const [row] = await db.select(
          'inquiries',
          `id=eq.${inquiryId}&select=telegram_status,telegram_notified_at,telegram_error`,
        );
        assert(
          row.telegram_status === 'sent',
          `telegram_status=sent 예상, 실제 ${row.telegram_status} (${row.telegram_error ?? '-'})`,
        );
        assert(row.telegram_notified_at, 'telegram_notified_at 이 비어 있습니다.');
        return `status=${row.telegram_status}`;
      });
    } else if (remoteTelegramConfigured) {
      // 배포본에 토큰이 꽂혀 있으면, 방금 넣은 문의가 실제로 발송되었는지
      // 확인합니다. 여기서 sent 면 진짜 텔레그램으로 한 통 나간 것입니다.
      await step('실제 텔레그램 발송(배포본)', async () => {
        const [row] = await db.select(
          'inquiries',
          `select=telegram_status,telegram_notified_at,telegram_error&id=eq.${enc(inquiryId)}`,
        );
        assert(
          row.telegram_status === 'sent',
          `telegram_status=sent 예상, 실제 ${row.telegram_status} (${row.telegram_error ?? '-'})`,
        );
        assert(row.telegram_notified_at, 'telegram_notified_at 이 비어 있습니다.');
        return '텔레그램으로 실제 발송됨 — 수신함을 확인하세요';
      });
    }

    // --- 10. 운영자 조회 뷰 ------------------------------------------------
    await step('운영자 조회 뷰(inquiry_threads)', async () => {
      const [row] = await db.select(
        'inquiry_threads',
        `session_id=eq.${sessionId}&select=inquirer_name,inquirer_email,message_count,inquiry_id,telegram_status`,
      );
      assert(row, '뷰에서 스레드를 찾을 수 없습니다.');
      assert(row.inquirer_email === testEmail, `뷰 이메일 불일치: ${row.inquirer_email}`);
      assert(row.inquiry_id === inquiryId, '뷰에 문의 건이 연결되지 않았습니다.');
      return `${row.inquirer_name} / 메시지 ${row.message_count}개`;
    });

    // --- 11. 정리 ---------------------------------------------------------
    await step('테스트 데이터 정리', async () => {
      await purgeTestData();

      // 방금 지운 조건 그대로 다시 묻지 않는다. 그 조건이 틀렸으면 검사까지
      // 같이 틀려서 "0개 남음" 으로 통과해버린다. 테스트 도메인 전체를 훑어
      // 이번 실행뿐 아니라 과거 실행이 흘린 행까지 잡는다.
      const leftoverInquiries = await db.select(
        'inquiries',
        'select=id,email&email=like.*@inquiry-desk.test',
      );
      assert(
        leftoverInquiries.length === 0,
        `문의 ${leftoverInquiries.length}개가 남았습니다: ${leftoverInquiries
          .map((r) => r.email)
          .join(', ')}`,
      );

      if (sessionId) {
        const leftoverMessages = await db.select(
          'chat_messages',
          `select=id&session_id=eq.${enc(sessionId)}`,
        );
        assert(
          leftoverMessages.length === 0,
          `대화 ${leftoverMessages.length}개가 남았습니다.`,
        );
      }
      return '문의/세션/메시지 삭제 완료';
    });
  } catch (err) {
    if (err instanceof Error && err.message !== 'server-boot-failed') {
      fail(currentStep ?? '예상치 못한 오류', err.message);
    }
  } finally {
    // 위에서 어디서 멎었든, 이 실행이 남긴 흔적은 지우고 끝냅니다.
    try {
      await purgeTestData();
    } catch (cleanupErr) {
      console.log(
        `  [33mWARN[0m  테스트 데이터 정리 실패 — 직접 지워야 할 수 있습니다 (${testEmail}): ` +
          (cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr)),
      );
    }
    if (server && !server.killed) {
      server.kill();
      await new Promise((r) => setTimeout(r, 500));
    }
    if (telegram) await telegram.close();
  }

  const failed = await report();
  process.exit(failed === 0 ? 0 : 1);
}

async function report() {
  const failed = results.filter((r) => !r.ok);
  console.log('\n--------------------------------------------');
  console.log(`통과 ${results.length - failed.length} / ${results.length}`);
  if (failed.length > 0) {
    console.log('\n실패한 검사:');
    for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
  } else {
    console.log('모든 검사 통과 ✅');
  }
  console.log('--------------------------------------------\n');

  await writeFile(
    path.join(ROOT, 'verify-report.json'),
    JSON.stringify({ total: results.length, failed: failed.length, results }, null, 2),
    'utf8',
  );

  return failed.length;
}

main().catch(async (err) => {
  fail('검증 스크립트 자체 오류', err instanceof Error ? err.stack ?? err.message : String(err));
  await report();
  process.exit(1);
});
