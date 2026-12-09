BEGIN;

CREATE TABLE IF NOT EXISTS marketing_ai_conversations (
id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
user_id UUID NOT NULL,
title TEXT NOT NULL DEFAULT 'Nova conversa',
specialty TEXT NOT NULL CHECK (specialty IN ('HOF', 'Odontologia')),
content_type TEXT NOT NULL DEFAULT 'Reels',
created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
CONSTRAINT marketing_ai_conversations_user_clinic_fkey FOREIGN KEY (clinic_id, user_id) REFERENCES users(clinic_id, id) ON DELETE CASCADE,
UNIQUE (clinic_id, id)
);

CREATE TABLE IF NOT EXISTS marketing_ai_messages (
id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
clinic_id UUID NOT NULL,
conversation_id UUID NOT NULL,
role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
content TEXT NOT NULL CHECK (length(btrim(content)) BETWEEN 1 AND 30000),
created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
CONSTRAINT marketing_ai_messages_conversation_clinic_fkey FOREIGN KEY (clinic_id, conversation_id) REFERENCES marketing_ai_conversations(clinic_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS marketing_ai_conversations_user_idx
ON marketing_ai_conversations (clinic_id, user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS marketing_ai_messages_history_idx
ON marketing_ai_messages (clinic_id, conversation_id, created_at);

COMMIT;
