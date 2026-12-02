// Test bootstrap must run before ESM dependency evaluation. Node 20 does not
// expose a native WebSocket, while the installed Supabase client expects one.
await import('../scripts/node20-compat.ts');

process.env.JIMISCOUT_STUB_EXTERNAL = 'true';
process.env.JIMISCOUT_USE_MEMORY_ONLY = 'true';
process.env.JIMISCOUT_DISABLE_DAEMON = 'true';
process.env.JIMISCOUT_ADMIN_TOKEN = 'test-admin-secret-token-2026';
process.env.WEBHOOK_SECRET = 'test-webhook-secret-2026';
// Resend is the primary mail path in production (Railway blocks outbound
// SMTP). Fake key for the resend-email suite; real sends are mocked there.
process.env.EMAIL_PROVIDER = 'resend';
process.env.RESEND_API_KEY = 're_test_key';
process.env.RESEND_FROM_EMAIL = 'info@jimyexport.ch';
process.env.RESEND_REPLY_TO = 'info@jimyexport.ch';
