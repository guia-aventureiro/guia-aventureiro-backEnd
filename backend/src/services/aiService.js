// backend/src/services/aiService.js
const Groq = require('groq-sdk');
const axios = require('axios');
const logger = require('../utils/logger');

// Fallback mock caso Groq falhe
const generateMockItinerary = ({ destination, startDate, endDate }) => {
  const diffTime = Math.abs(new Date(endDate) - new Date(startDate));
  const days = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;

  const mockDays = [];

  for (let i = 1; i <= days; i++) {
    const date = new Date(startDate);
    date.setDate(date.getDate() + (i - 1));

    mockDays.push({
      dayNumber: i,
      title: `Explorando ${destination.city} - Dia ${i}`,
      activities: [
        {
          time: '09:00',
          title: 'Café da manhã local',
          description: `Experimente a culinária típica de ${destination.city}`,
          location: {
            name: 'Café Central',
            address: `Centro de ${destination.city}`,
            coordinates: { lat: -23.55052, lng: -46.633308 },
          },
          estimatedCost: 30,
          duration: 60,
          category: 'alimentacao',
        },
        {
          time: '10:30',
          title: 'Visita ao centro histórico',
          description: `Conheça os principais pontos turísticos de ${destination.city}`,
          location: {
            name: 'Centro Histórico',
            address: `Centro de ${destination.city}`,
            coordinates: { lat: -23.55152, lng: -46.634308 },
          },
          estimatedCost: 50,
          duration: 180,
          category: 'atracao',
        },
        {
          time: '14:00',
          title: 'Almoço em restaurante típico',
          description: 'Saboreie pratos tradicionais da região',
          location: {
            name: 'Restaurante Tradicional',
            address: `Centro de ${destination.city}`,
            coordinates: { lat: -23.55252, lng: -46.635308 },
          },
          estimatedCost: 80,
          duration: 90,
          category: 'alimentacao',
        },
        {
          time: '16:00',
          title: 'Compras e souvenirs',
          description: 'Visite mercados locais e lojas de artesanato',
          location: {
            name: 'Mercado Municipal',
            address: `Centro de ${destination.city}`,
            coordinates: { lat: -23.55352, lng: -46.636308 },
          },
          estimatedCost: 100,
          duration: 120,
          category: 'compras',
        },
        {
          time: '19:00',
          title: 'Jantar com vista',
          description: 'Encerre o dia com um jantar especial',
          location: {
            name: 'Restaurante Panorâmico',
            address: `Centro de ${destination.city}`,
            coordinates: { lat: -23.55452, lng: -46.637308 },
          },
          estimatedCost: 120,
          duration: 120,
          category: 'alimentacao',
        },
      ],
    });
  }

  return { days: mockDays };
};

const buildPrompt = ({ destination, startDate, endDate, budget, preferences }) => {
  const diffTime = Math.abs(new Date(endDate) - new Date(startDate));
  const days = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;

  return `
Você é um especialista em planejamento de viagens. Crie um roteiro detalhado em português brasileiro para:

**Destino:** ${destination.city}, ${destination.country}
**Duração:** ${days} dias (${startDate} até ${endDate})
**Orçamento:** ${budget.level} (${budget.currency})
**Estilo de viagem:** ${preferences.travelStyle || 'relaxante'}
**Ritmo:** ${preferences.pace || 'moderado'}
**Interesses:** ${(preferences.interests || []).join(', ') || 'geral'}

IMPORTANTE: Para cada dia, forneça atividades variadas e interessantes. Inclua:
- Horários realistas (formato 24h como "09:00")
- Custos estimados em ${budget.currency} apropriados ao nível "${budget.level}"
- Coordenadas geográficas reais ou próximas do destino
- Categorias corretas: transporte, alimentacao, atracao, hospedagem, compras, outro

Retorne APENAS um JSON válido neste formato exato:
{
  "days": [
    {
      "dayNumber": 1,
      "title": "Título criativo do dia",
      "activities": [
        {
          "time": "09:00",
          "title": "Nome da atividade",
          "description": "Descrição envolvente e detalhada",
          "location": {
            "name": "Nome do local específico",
            "address": "Endereço completo real",
            "coordinates": { "lat": -23.550520, "lng": -46.633308 }
          },
          "estimatedCost": 50,
          "duration": 120,
          "category": "atracao"
        }
      ]
    }
  ]
}
`.trim();
};

const parseJsonResponse = (content) => {
  const cleaned = content
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  const parsed = JSON.parse(cleaned);
  if (!Array.isArray(parsed.days) || parsed.days.length === 0) {
    throw new Error('Resposta da IA não contém dias válidos');
  }
  return parsed;
};

const isPlaceholderKey = (key) => {
  const normalizedKey = key?.trim().toLowerCase();
  return (
    !normalizedKey ||
    normalizedKey.startsWith('test-') ||
    [
      'your_groq_api_key_here',
      'your_gemini_api_key_here',
      'sua_chave_gemini',
      'chave_do_fallback',
      'gsk_xxxxxxxxxxxxx',
    ].includes(normalizedKey)
  );
};

const logProviderFailure = (provider, error) => {
  const providerError = error?.error || error?.response?.data?.error;
  const responseData = error?.response?.data;
  const details = {
    name: error?.name,
    status: error?.status || error?.response?.status,
    code: error?.code || providerError?.code || responseData?.code,
    requestId:
      error?.headers?.['x-request-id'] || error?.response?.headers?.['x-request-id'],
    message: String(
      providerError?.message || responseData?.message || error?.message || 'Erro desconhecido'
    ).slice(0, 500),
  };

  logger.error(`Falha no provedor ${provider}: ${JSON.stringify(details)}`);
};

const generateWithGroq = async (prompt) => {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (isPlaceholderKey(apiKey)) return null;

  const groq = new Groq({ apiKey });
  const completion = await groq.chat.completions.create({
    model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
    messages: [
      {
        role: 'system',
        content:
          'Você é um assistente de viagens especializado em criar roteiros detalhados e otimizados. Sempre responda APENAS com JSON válido, sem texto adicional.',
      },
      { role: 'user', content: prompt },
    ],
    response_format: { type: 'json_object' },
    temperature: 0.7,
    max_tokens: 8000,
  });

  return parseJsonResponse(completion.choices[0].message.content);
};

const generateWithFallback = async (prompt) => {
  const baseUrl = process.env.AI_FALLBACK_URL?.trim();
  const apiKey = process.env.AI_FALLBACK_API_KEY?.trim();
  const model = process.env.AI_FALLBACK_MODEL?.trim();
  if (!baseUrl || isPlaceholderKey(apiKey) || !model) {
    logger.warn('Fallback de IA não configurado; defina AI_FALLBACK_URL, AI_FALLBACK_API_KEY e AI_FALLBACK_MODEL');
    return null;
  }

  const endpoint = baseUrl.replace(/\/$/, '').endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl.replace(/\/$/, '')}/chat/completions`;

  const response = await axios.post(
    endpoint,
    {
      model,
      messages: [
        {
          role: 'system',
          content:
            'Você é um assistente de viagens especializado em criar roteiros detalhados e otimizados. Sempre responda APENAS com JSON válido, sem texto adicional.',
        },
        { role: 'user', content: prompt },
      ],
      response_format: { type: 'json_object' },
      temperature: 0.7,
      max_tokens: 8000,
    },
    {
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      timeout: 60000,
    }
  );

  return parseJsonResponse(response.data.choices[0].message.content);
};

const generateItinerary = async (input) => {
  const isTestMode = process.env.TEST_MODE === 'true' || process.env.NODE_ENV === 'test';
  if (isTestMode) {
    logger.info('Usando fixture de IA apenas em ambiente de teste');
    return generateMockItinerary(input);
  }

  const groqApiKey = process.env.GROQ_API_KEY;
  const prompt = buildPrompt(input);

  if (!isPlaceholderKey(groqApiKey)) {
    try {
      logger.info('Gerando roteiro com Groq AI');
      const result = await generateWithGroq(prompt);
      logger.info('Roteiro gerado com Groq');
      return result;
    } catch (error) {
      logProviderFailure('Groq', error);
    }
  } else {
    logger.warn('GROQ_API_KEY não configurada');
  }

  try {
    logger.info('Tentando provedor de fallback configurado');
    const fallback = await generateWithFallback(prompt);
    if (fallback) {
      logger.info('Roteiro gerado com provedor de fallback');
      return fallback;
    }
  } catch (error) {
    logProviderFailure('fallback', error);
  }

  const unavailableError = new Error('Nenhum provedor de IA está disponível no momento');
  unavailableError.statusCode = 503;
  throw unavailableError;
};

module.exports = {
  generateItinerary,
};
