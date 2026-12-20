import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import type { ModelProfile } from '../../../src/shared/ipc-channels'

type IpcHandler = (...args: unknown[]) => Promise<unknown>

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, IpcHandler>(),
}))

vi.mock('electron', () => ({
  app: { getLocale: () => 'zh-CN' },
  ipcMain: { handle: vi.fn((channel: string, handler: IpcHandler) => { mocks.handlers.set(channel, handler) }) },
}))

vi.mock('../../utils/config-utils', () => ({
  MODELS_CONFIG_PATH: 'models.json',
  GLOBAL_CONFIG_PATH: 'config.json',
  DEFAULT_GLOBAL_CONFIG: { proxy: { enabled: false } },
  readJsonFile: vi.fn((filePath: string, fallback: unknown) => filePath === 'models.json' ? [] : fallback),
  tryReadJsonFile: vi.fn(() => ({ status: 'missing' })),
  writeJsonFile: vi.fn(),
}))

import { registerLLMController } from '../llm-controller'

function testConnection(model: ModelProfile): Promise<{ success: boolean; failure?: unknown }> {
  const handler = mocks.handlers.get('llm:test-connection')
  if (!handler) throw new Error('Missing llm:test-connection handler')
  return Promise.resolve(handler({}, model)) as Promise<{ success: boolean; failure?: unknown }>
}

const baseGeminiModel: ModelProfile = {
  id: 'vertex-test',
  name: 'Vertex Gemini',
  provider: 'gemini',
  protocol: 'gemini',
  modelName: 'gemini-2.5-pro',
  apiKey: 'vertex-api-key',
  baseUrl: 'https://aiplatform.googleapis.com/v1/publishers/google',
  temperature: 0.7,
  maxTokens: 4096,
  purposes: ['generation'],
}

beforeAll(() => {
  registerLLMController()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('llm:test-connection for Gemini and Vertex AI endpoints', () => {
  it.each([
    {
      label: 'Vertex global /v1/publishers/google',
      baseUrl: 'https://aiplatform.googleapis.com/v1/publishers/google',
      expectedUrl: 'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-pro:generateContent',
    },
    {
      label: 'Vertex regional endpoint',
      baseUrl: 'https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1/publishers/google',
      expectedUrl: 'https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1/publishers/google/models/gemini-2.5-pro:generateContent',
    },
    {
      label: 'Vertex with /models suffix',
      baseUrl: 'https://aiplatform.googleapis.com/v1/publishers/google/models',
      expectedUrl: 'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-pro:generateContent',
    },
    {
      label: 'Vertex bare domain',
      baseUrl: 'https://aiplatform.googleapis.com',
      expectedUrl: 'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-pro:generateContent',
    },
    {
      label: 'Vertex /v1',
      baseUrl: 'https://aiplatform.googleapis.com/v1',
      expectedUrl: 'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-pro:generateContent',
    },
    {
      label: 'AI Studio standard',
      baseUrl: 'https://generativelanguage.googleapis.com',
      expectedUrl: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent',
    },
    {
      label: 'AI Studio with /v1beta',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      expectedUrl: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent',
    },
    {
      label: 'Custom proxy bare',
      baseUrl: 'https://proxy.example.test',
      expectedUrl: 'https://proxy.example.test/v1beta/models/gemini-2.5-pro:generateContent',
    },
    {
      label: 'Custom proxy with /v1beta',
      baseUrl: 'https://proxy.example.test/v1beta',
      expectedUrl: 'https://proxy.example.test/v1beta/models/gemini-2.5-pro:generateContent',
    },
    {
      label: 'Custom proxy with /v1',
      baseUrl: 'https://proxy.example.test/v1',
      expectedUrl: 'https://proxy.example.test/v1/models/gemini-2.5-pro:generateContent',
    },
  ])('tests $label via POST generateContent with x-goog-api-key header', async ({ baseUrl, expectedUrl }) => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'hello' }] }, finishReason: 'STOP' }],
      }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await testConnection({ ...baseGeminiModel, baseUrl })

    expect(result).toEqual({ success: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(expectedUrl)
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('vertex-api-key')
    expect(url).not.toContain('key=')
    if (baseUrl.toLowerCase().includes('aiplatform.googleapis.com')) {
      expect(url).not.toContain('/v1beta')
    }
  })
})
