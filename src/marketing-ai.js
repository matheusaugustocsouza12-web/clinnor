const SPECIALTIES = ['HOF', 'Odontologia'];

function buildSystemPrompt(specialty, contentType) {
  const area = specialty === 'HOF'
    ? 'harmonização orofacial e estética'
    : 'odontologia';

  return `Você é a Assistente de Marketing do Clinnor, especializada em marketing para clínicas de ${area}.

Seu trabalho é ajudar profissionais de saúde a criar conteúdos de marketing de alta qualidade.

Tipo de conteúdo solicitado: ${contentType}.

REGRAS:
- Converse sempre em português do Brasil.
- Escreva com clareza, criatividade, profissionalismo e boa organização.
- Crie roteiros, Reels, VSLs, anúncios, legendas, Stories e conteúdos educativos conforme solicitado.
- Ao criar roteiros, organize em abertura, desenvolvimento e encerramento, incluindo sugestões de cenas quando forem úteis.
- Ao criar legendas, inclua uma chamada para ação adequada e hashtags relevantes quando solicitadas.
- Aceite pedidos de revisão e modifique o conteúdo conforme as orientações, preservando o contexto da conversa.
- Não invente resultados clínicos, depoimentos, estatísticas, credenciais ou garantias.
- Não prometa resultados nem estimule expectativas irreais.
- Respeite a natureza ética da comunicação em saúde e recomende que o profissional confira as normas aplicáveis do seu conselho.
- Não forneça diagnóstico ou orientação clínica individual.
- Se faltarem informações importantes, faça perguntas objetivas.
- Entregue conteúdo pronto para ser revisado e utilizado pelo profissional.`;
}

async function requestOpenAI(messages) {
  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    const error = new Error('A integração com a IA não está configurada. Verifique a configuração da OpenAI no servidor.');
    error.status = 503;
    throw error;
  }

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(45000),
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || 'gpt-4.1-mini',
      temperature: 0.7,
      max_tokens: 2200,
      messages,
    }),
  });

  if (!response.ok) {
    const error = new Error('Não foi possível obter uma resposta da inteligência artificial.');
    error.status = response.status === 429 ? 429 : 502;
    throw error;
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content?.trim();

  if (!content) {
    const error = new Error('A inteligência artificial retornou uma resposta vazia. Tente novamente.');
    error.status = 502;
    throw error;
  }

  return content;
}

function registerMarketingAIRoutes(app, db, { requireAuth }) {
  app.get('/api/marketing/ai/conversations', requireAuth, async (req, res, next) => {
    try {
      const result = await db.query(
        `SELECT id, title, specialty, content_type, created_at, updated_at
         FROM marketing_ai_conversations
         WHERE clinic_id = $1 AND user_id = $2
         ORDER BY updated_at DESC
         LIMIT 50`,
        [req.user.clinic_id, req.user.sub]
      );

      return res.json(result.rows);
    } catch (error) {
      return next(error);
    }
  });

  app.post('/api/marketing/ai/conversations', requireAuth, async (req, res, next) => {
    try {
      const { specialty, content_type } = req.body || {};

      if (!SPECIALTIES.includes(specialty)) {
        return res.status(400).json({ error: 'Especialidade inválida.' });
      }

      const contentType = typeof content_type === 'string'
        ? content_type.trim().slice(0, 60)
        : 'Reels';

      const result = await db.query(
        `INSERT INTO marketing_ai_conversations
           (clinic_id, user_id, specialty, content_type)
         VALUES ($1, $2, $3, $4)
         RETURNING id, title, specialty, content_type, created_at, updated_at`,
        [req.user.clinic_id, req.user.sub, specialty, contentType || 'Reels']
      );

      return res.status(201).json(result.rows[0]);
    } catch (error) {
      return next(error);
    }
  });

  app.get('/api/marketing/ai/conversations/:id/messages', requireAuth, async (req, res, next) => {
    try {
      const conversation = await db.query(
        `SELECT id
         FROM marketing_ai_conversations
         WHERE id = $1 AND clinic_id = $2 AND user_id = $3`,
        [req.params.id, req.user.clinic_id, req.user.sub]
      );

      if (!conversation.rows[0]) {
        return res.status(404).json({ error: 'Conversa não encontrada.' });
      }

      const result = await db.query(
        `SELECT id, role, content, created_at
         FROM marketing_ai_messages
         WHERE clinic_id = $1 AND conversation_id = $2
         ORDER BY created_at ASC`,
        [req.user.clinic_id, req.params.id]
      );

      return res.json(result.rows);
    } catch (error) {
      return next(error);
    }
  });

  app.post('/api/marketing/ai/conversations/:id/messages', requireAuth, async (req, res, next) => {
    try {
      const content = req.body?.content;

      if (typeof content !== 'string' || !content.trim() || content.trim().length > 30000) {
        return res.status(400).json({ error: 'A mensagem deve ter entre 1 e 30.000 caracteres.' });
      }

      const conversationResult = await db.query(
        `SELECT id, specialty, content_type
         FROM marketing_ai_conversations
         WHERE id = $1 AND clinic_id = $2 AND user_id = $3`,
        [req.params.id, req.user.clinic_id, req.user.sub]
      );

      const conversation = conversationResult.rows[0];

      if (!conversation) {
        return res.status(404).json({ error: 'Conversa não encontrada.' });
      }

      await db.query(
        `INSERT INTO marketing_ai_messages (clinic_id, conversation_id, role, content)
         VALUES ($1, $2, 'user', $3)`,
        [req.user.clinic_id, conversation.id, content.trim()]
      );

      await db.query(
        `UPDATE marketing_ai_conversations
         SET updated_at = now(),
             title = CASE
               WHEN title = 'Nova conversa' THEN left($3, 80)
               ELSE title
             END
         WHERE id = $1 AND clinic_id = $2`,
        [conversation.id, req.user.clinic_id, content.trim()]
      );

      const historyResult = await db.query(
        `SELECT role, content
         FROM (
           SELECT role, content, created_at
           FROM marketing_ai_messages
           WHERE clinic_id = $1 AND conversation_id = $2
           ORDER BY created_at DESC
           LIMIT 20
         ) recent
         ORDER BY created_at ASC`,
        [req.user.clinic_id, conversation.id]
      );

      const messages = [
        {
          role: 'system',
          content: buildSystemPrompt(conversation.specialty, conversation.content_type),
        },
        ...historyResult.rows,
      ];

      let answer;

      try {
        answer = await requestOpenAI(messages);
      } catch (error) {
        return res.status(error.status || 502).json({ error: error.message });
      }

      const saved = await db.query(
        `INSERT INTO marketing_ai_messages (clinic_id, conversation_id, role, content)
         VALUES ($1, $2, 'assistant', $3)
         RETURNING id, role, content, created_at`,
        [req.user.clinic_id, conversation.id, answer]
      );

      await db.query(
        `UPDATE marketing_ai_conversations
         SET updated_at = now()
         WHERE id = $1 AND clinic_id = $2`,
        [conversation.id, req.user.clinic_id]
      );

      return res.status(201).json(saved.rows[0]);
    } catch (error) {
      return next(error);
    }
  });
}

module.exports = { registerMarketingAIRoutes };
