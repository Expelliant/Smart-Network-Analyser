// Minimal mocks for browser APIs used by components during tests
// Add jest-dom matchers (toBeInTheDocument etc.)
try {
  require('@testing-library/jest-dom/extend-expect')
} catch (e) {
  // ignore if not installed in some environments
}

// Fallback: if jest-dom isn't available, provide a minimal toBeInTheDocument matcher
try {
  if (typeof expect !== 'undefined' && !expect.toBeInTheDocument) {
    expect.extend({
      toBeInTheDocument(received) {
        const pass = received !== null && received !== undefined && typeof document !== 'undefined' && document.contains(received);
        return {
          pass,
          message: () => (pass ? 'element is in the document' : 'element is not in the document')
        }
      }
    })
  }
} catch (e) {
  // ignore
}

// Minimal mocks for browser APIs used by components during tests
if (typeof globalThis.ResizeObserver === 'undefined') {
  class ResizeObserver {
    constructor(callback) { this.callback = callback }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = ResizeObserver
}

// Provide a basic fetch polyfill if needed (tests mock fetch explicitly)
if (typeof globalThis.fetch === 'undefined') {
  globalThis.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) })
}

// Mock recharts to avoid ResponsiveContainer zero-size warnings in jsdom
// We provide simple component stubs used during tests
try {
  const React = require('react')
  jest.mock('recharts', () => ({
    ResponsiveContainer: ({ children }) => React.createElement('div', { style: { width: 400, height: 300 } }, children),
    LineChart: ({ children }) => React.createElement('div', null, children),
    Line: () => React.createElement('div', null),
    AreaChart: ({ children }) => React.createElement('div', null, children),
    Area: () => React.createElement('div', null),
    XAxis: () => React.createElement('div', null),
    YAxis: () => React.createElement('div', null),
    Tooltip: () => React.createElement('div', null),
    CartesianGrid: () => React.createElement('div', null),
    Legend: () => React.createElement('div', null),
    BarChart: ({ children }) => React.createElement('div', null, children),
    Bar: () => React.createElement('div', null),
    PieChart: ({ children }) => React.createElement('div', null, children),
    Pie: () => React.createElement('div', null),
  }))
} catch (e) {
  // If jest or react not available in this context, ignore
}
