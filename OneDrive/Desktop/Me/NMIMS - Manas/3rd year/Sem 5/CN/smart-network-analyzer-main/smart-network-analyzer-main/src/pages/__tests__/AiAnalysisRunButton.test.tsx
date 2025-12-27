import React from 'react'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import AiAnalysisPage from '../AiAnalysisPage'

const mockAnalyze = {
  score: 85,
  label: 'Good',
  breakdown: { latency: 90, bandwidth: 80, packetLoss: 70, jitter: 90 },
  summary: 'Network score 85/100. Good.',
  summary_points: ['Network score 85/100 (Good)', 'No major anomalies detected.'],
  anomalies: [],
  anomalies_points: [],
  root_causes: [],
  root_causes_points: [],
  recommendations: ['Keep monitoring'],
  recommendations_points: ['Keep monitoring']
}

beforeEach(() => {
  global.fetch = jest.fn((url: any, opts?: any) => {
    const s = String(url || '')
    if (s.endsWith('/realmetrics')) {
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ latency: 10, jitter: 1, packetLoss: 0, bandwidth: 100 }) } as any)
    }
    if (s.endsWith('/analyze')) {
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(mockAnalyze) } as any)
    }
    return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) } as any)
  }) as any
})

afterEach(() => {
  jest.restoreAllMocks()
})

test('Run full analysis button triggers POST /analyze and shows full backend answer', async () => {
  render(<AiAnalysisPage />)
  // Wait for initial fetches
  await waitFor(() => expect(global.fetch).toHaveBeenCalled())

  // Click run full analysis button
  const runBtn = await screen.findByText(/Run full analysis/i)
  fireEvent.click(runBtn)

  // Wait for analyze to be called
  await waitFor(() => expect((global.fetch as jest.Mock).mock.calls.some(c => c[0].endsWith('/analyze'))).toBeTruthy())

  // Open full backend answer
  const toggle = await screen.findByText(/Show full backend answer/i)
  fireEvent.click(toggle)

  // The summary points should be visible (may appear multiple times in the UI)
  const matches = await screen.findAllByText(/Network score 85\/100 \(Good\)/i)
  expect(matches.length).toBeGreaterThanOrEqual(1)
  expect(screen.getAllByText(/No major anomalies detected\./i).length).toBeGreaterThanOrEqual(1)
})
