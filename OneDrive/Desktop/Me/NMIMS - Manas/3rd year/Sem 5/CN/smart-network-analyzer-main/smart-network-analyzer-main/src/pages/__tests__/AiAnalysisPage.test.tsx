import React from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import AiAnalysisPage from '../AiAnalysisPage'

// Mock fetch to return deterministic analyze JSON
const mockAnalyze = {
  score: 41,
  label: 'Needs Attention',
  breakdown: { latency: 50, bandwidth: 20, packetLoss: 50, jitter: 50 },
  summary: 'Network score 41/100. Needs Attention.',
  anomalies: ['High latency detected'],
  root_causes: ['Possible congestion'],
  recommendations: ['Restart router']
}

beforeEach(() => {
  global.fetch = jest.fn((url, opts) => {
    const u = String(url);
    if (u.endsWith('/analyze')) {
      return Promise.resolve({ ok: true, json: () => Promise.resolve(mockAnalyze) } as any)
    }
    // provide a neutral successful response for other endpoints to avoid
    // code paths that expect .ok === true
    return Promise.resolve({ ok: true, json: () => Promise.resolve({}) } as any)
  })
})

afterEach(() => {
  jest.restoreAllMocks()
})

test('renders AI analysis from /analyze', async () => {
  render(<AiAnalysisPage />)
  await waitFor(() => expect(global.fetch).toHaveBeenCalled())
  expect(screen.getByText(/AI Deep Network Analysis/i)).toBeTruthy()
  // Score should render (may appear multiple times: header and summary)
  const matches = await screen.findAllByText(/41\/100/)
  expect(matches.length).toBeGreaterThanOrEqual(1)
})
