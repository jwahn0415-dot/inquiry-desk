#!/usr/bin/env node
/**
 * 텔레그램 알림 연결 자동화.
 *
 * .env.local 의 TELEGRAM_BOT_TOKEN 만 채워두고 실행하면:
 *   1) 토큰이 유효한지 확인하고 (getMe)
 *   2) 봇에게 온 메시지에서 chat id 를 찾아내고 (getUpdates)
 *   3) .env.local 에 TELEGRAM_CHAT_ID 를 써 넣고
 *   4) 실제로 테스트 알림을 한 통 보냅니다.
 *
 * 토큰과 chat id 는 화면에 출력하지 않습니다.
 *
 *   node scripts/setup-telegram.mjs
 */

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = path.resolve(import.meta.dirname, '..');
const ENV_FILE = path.join(ROOT, '.env.local');
const API = 'https://api.telegram.org';

function die(message, hint) {
  console.log(`\n  ✗ ${message}`);
  if (hint) console.log(`    ${hint}`);
  console.log('');
  process.exit(1);
}

function ok(message) {
  console.log(`  ✓ ${message}`);
}

async function readEnv() {
  if (!existsSync(ENV_FILE)) die('.env.local 이 없습니다.');
  const text = await readFile(ENV_FILE, 'utf8');
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (m) env[m[1]] = m[2].trim();
  }
  return { text, env };
}

/** .env.local 의 한 줄을 갈아끼웁니다. 없으면 끝에 붙입니다. */
async function setEnvValue(key, value) {
  const text = await readFile(ENV_FILE, 'utf8');
  const re = new RegExp(`^${key}=.*$`, 'm');
  const next = re.test(text)
    ? text.replace(re, `${key}=${value}`)
    : `${text.replace(/\s*$/, '')}\n${key}=${value}\n`;
  await writeFile(ENV_FILE, next, 'utf8');
}

async function callApi(token, method, body) {
  const res = await fetch(`${API}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await res.json().catch(() => null);
  if (!payload?.ok) {
    const detail = payload?.description ?? `HTTP ${res.status}`;
    throw new Error(detail);
  }
  return payload.result;
}

async function main() {
  console.log('\n=== 텔레그램 알림 연결 ===\n');

  const { env } = await readEnv();
  const token = env.TELEGRAM_BOT_TOKEN;

  if (!token) {
    die(
      '.env.local 에 TELEGRAM_BOT_TOKEN 이 비어 있습니다.',
      '@BotFather 에서 /newbot 으로 받은 토큰을 먼저 넣어주세요.',
    );
  }

  // 1) 토큰 확인
  let me;
  try {
    me = await callApi(token, 'getMe');
  } catch (err) {
    die(
      `토큰이 유효하지 않습니다: ${err.message}`,
      '@BotFather 가 준 토큰 전체(숫자:문자 형태)를 그대로 넣었는지 확인해 주세요.',
    );
  }
  ok(`봇 확인됨: @${me.username} (${me.first_name})`);

  // 2) chat id 찾기
  let chatId = env.TELEGRAM_CHAT_ID || null;

  if (!chatId) {
    let updates = [];
    try {
      updates = await callApi(token, 'getUpdates', { timeout: 0 });
    } catch (err) {
      die(`메시지를 읽지 못했습니다: ${err.message}`);
    }

    const chats = new Map();
    for (const u of updates) {
      const msg = u.message ?? u.channel_post ?? u.edited_message;
      if (msg?.chat?.id) {
        chats.set(String(msg.chat.id), msg.chat);
      }
    }

    if (chats.size === 0) {
      die(
        '봇에게 온 메시지가 없어 chat id 를 찾을 수 없습니다.',
        `텔레그램에서 @${me.username} 를 찾아 아무 말이나 한 마디 보낸 뒤 이 명령을 다시 실행해 주세요.`,
      );
    }

    if (chats.size > 1) {
      console.log(`\n  여러 대화가 있습니다. 알림 받을 곳을 골라 .env.local 의`);
      console.log(`  TELEGRAM_CHAT_ID 에 직접 넣어주세요:\n`);
      for (const [id, chat] of chats) {
        const label = chat.title ?? [chat.first_name, chat.last_name].filter(Boolean).join(' ');
        console.log(`    ${id}  —  ${label} (${chat.type})`);
      }
      console.log('');
      process.exit(1);
    }

    const [[id, chat]] = [...chats];
    chatId = id;
    const label = chat.title ?? [chat.first_name, chat.last_name].filter(Boolean).join(' ');
    ok(`받는 사람 확인됨: ${label} (${chat.type})`);

    await setEnvValue('TELEGRAM_CHAT_ID', chatId);
    ok('.env.local 에 TELEGRAM_CHAT_ID 저장');
  } else {
    ok('.env.local 에 이미 TELEGRAM_CHAT_ID 가 있습니다');
  }

  // 3) 실제로 한 통 보내보기
  try {
    await callApi(token, 'sendMessage', {
      chat_id: chatId,
      text:
        '✅ <b>연결 확인</b>\n\n' +
        '고객지원 데스크 문의 알림이 이 대화로 전달됩니다.\n' +
        '<i>이 메시지가 보이면 설정이 끝난 것입니다.</i>',
      parse_mode: 'HTML',
    });
  } catch (err) {
    die(
      `테스트 알림 전송에 실패했습니다: ${err.message}`,
      '봇을 차단했거나, 그룹이라면 봇이 그룹에서 나간 상태일 수 있습니다.',
    );
  }
  ok('테스트 알림을 보냈습니다 — 텔레그램을 확인해 주세요');

  console.log('\n다음 단계: Vercel 에 같은 값을 올리고 재배포합니다.\n');
}

main().catch((err) => {
  die(`예상치 못한 오류: ${err?.message ?? err}`);
});
