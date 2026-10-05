/**
 * Supabase 스키마에서 생성한 타입 (supabase MCP generate_typescript_types 기준).
 * 마이그레이션을 바꾸면 이 파일도 다시 생성해야 합니다.
 */

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: '14.18';
  };
  public: {
    Tables: {
      chat_messages: {
        Row: {
          id: number;
          session_id: string;
          created_at: string;
          role: string;
          content: string;
          model: string | null;
          prompt_tokens: number | null;
          completion_tokens: number | null;
          latency_ms: number | null;
          error: string | null;
        };
        Insert: {
          id?: never;
          session_id: string;
          created_at?: string;
          role: string;
          content: string;
          model?: string | null;
          prompt_tokens?: number | null;
          completion_tokens?: number | null;
          latency_ms?: number | null;
          error?: string | null;
        };
        Update: {
          id?: never;
          session_id?: string;
          created_at?: string;
          role?: string;
          content?: string;
          model?: string | null;
          prompt_tokens?: number | null;
          completion_tokens?: number | null;
          latency_ms?: number | null;
          error?: string | null;
        };
        Relationships: [];
      };
      chat_sessions: {
        Row: {
          id: string;
          visitor_key: string;
          created_at: string;
          last_message_at: string;
          message_count: number;
          display_name: string | null;
          email: string | null;
          phone: string | null;
          user_agent: string | null;
          referrer: string | null;
        };
        Insert: {
          id?: string;
          visitor_key: string;
          created_at?: string;
          last_message_at?: string;
          message_count?: number;
          display_name?: string | null;
          email?: string | null;
          phone?: string | null;
          user_agent?: string | null;
          referrer?: string | null;
        };
        Update: {
          id?: string;
          visitor_key?: string;
          created_at?: string;
          last_message_at?: string;
          message_count?: number;
          display_name?: string | null;
          email?: string | null;
          phone?: string | null;
          user_agent?: string | null;
          referrer?: string | null;
        };
        Relationships: [];
      };
      inquiries: {
        Row: {
          id: string;
          created_at: string;
          updated_at: string;
          name: string;
          email: string;
          phone: string | null;
          company: string | null;
          category: string | null;
          message: string;
          visitor_key: string | null;
          chat_session_id: string | null;
          source: string;
          status: string;
          telegram_status: string;
          telegram_notified_at: string | null;
          telegram_error: string | null;
          user_agent: string | null;
          referrer: string | null;
        };
        Insert: {
          id?: string;
          created_at?: string;
          updated_at?: string;
          name: string;
          email: string;
          phone?: string | null;
          company?: string | null;
          category?: string | null;
          message: string;
          visitor_key?: string | null;
          chat_session_id?: string | null;
          source?: string;
          status?: string;
          telegram_status?: string;
          telegram_notified_at?: string | null;
          telegram_error?: string | null;
          user_agent?: string | null;
          referrer?: string | null;
        };
        Update: {
          id?: string;
          created_at?: string;
          updated_at?: string;
          name?: string;
          email?: string;
          phone?: string | null;
          company?: string | null;
          category?: string | null;
          message?: string;
          visitor_key?: string | null;
          chat_session_id?: string | null;
          source?: string;
          status?: string;
          telegram_status?: string;
          telegram_notified_at?: string | null;
          telegram_error?: string | null;
          user_agent?: string | null;
          referrer?: string | null;
        };
        Relationships: [];
      };
    };
    Views: {
      inquiry_threads: {
        Row: {
          session_id: string | null;
          visitor_key: string | null;
          inquirer_name: string | null;
          inquirer_email: string | null;
          first_seen_at: string | null;
          last_message_at: string | null;
          message_count: number | null;
          inquiry_id: string | null;
          inquiry_message: string | null;
          inquiry_status: string | null;
          telegram_status: string | null;
        };
        Relationships: [];
      };
    };
    Functions: Record<never, never>;
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};

export type InquiryRow = Database['public']['Tables']['inquiries']['Row'];
export type InquiryInsert = Database['public']['Tables']['inquiries']['Insert'];
export type ChatSessionRow = Database['public']['Tables']['chat_sessions']['Row'];
export type ChatMessageRow = Database['public']['Tables']['chat_messages']['Row'];
export type ChatMessageInsert =
  Database['public']['Tables']['chat_messages']['Insert'];
