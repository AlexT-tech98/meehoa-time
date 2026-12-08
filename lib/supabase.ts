/// <reference types="vite/client" />
import { createClient } from '@supabase/supabase-js';

const processEnv =
  typeof process !== 'undefined' && process.env ? process.env : undefined;

const url =
  processEnv?.NEXT_PUBLIC_SUPABASE_URL ||
  import.meta.env?.VITE_SUPABASE_URL ||
  '';

const key =
  processEnv?.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  processEnv?.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env?.VITE_SUPABASE_ANON_KEY ||
  import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY ||
  '';

export const hasSupabase = Boolean(url && key && !url.includes('YOUR_PROJECT'));

export const supabase = hasSupabase
  ? createClient(url, key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;
