const { test, expect } = require('@playwright/test');

// Use APP_URL env variable to override the default (useful if your Vite runs on 8080)
const APP_URL = process.env.APP_URL || 'http://127.0.0.1:5173';

test.describe('Smart Network Analyzer - Chat UI', () => {
  test('chat message, persistence, new chat, run speedtest', async ({ page }) => {
    await page.goto(APP_URL, { waitUntil: 'networkidle' });

    // Open chat
    await page.click('button[aria-label="Open AI Chat"]');

    // Ensure input is visible
    const input = page.locator('input[placeholder="Type your question..."]');
    await expect(input).toBeVisible();

    // Send a chat message
    const message = 'Playwright test message';
    await input.fill(message);
    await page.click('button:has-text("Send")');

    // The user's message should appear inside the chat exactly once
    const userMsg = page.locator('div', { hasText: `You: ${message}` });
    await expect(userMsg).toHaveCount(1);

    // Reload the page and ensure the message persists
    await page.reload({ waitUntil: 'networkidle' });
    // Re-open chat after reload
    await page.click('button[aria-label="Open AI Chat"]');
    await expect(page.locator('div', { hasText: `You: ${message}` })).toHaveCount(1);

    // Click New Chat and ensure chat is cleared
    await page.click('button:has-text("New Chat")');
    await expect(page.locator('div:has-text("Ask me anything about your network!")')).toHaveCount(1);

    // Close the chat and trigger a run-speedtest, ensure backend /run-speedtest is called
    // Wait for network response to /run-speedtest
    const [resp] = await Promise.all([
      page.waitForResponse(r => r.url().includes('/run-speedtest') && r.status() === 200, { timeout: 120000 }),
      page.click('button:has-text("Run Speed Test")')
    ]);
    const json = await resp.json();
    // basic assertions
    expect(json).toHaveProperty('download');
    expect(json).toHaveProperty('upload');
  });
});
