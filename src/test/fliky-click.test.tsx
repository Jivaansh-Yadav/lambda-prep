import { describe, expect, it } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider, Outlet } from '@tanstack/react-router';
import { DynamicIsland } from '@/components/lambda-prep/dynamic-island';
import { ThemeProvider } from '@/lib/theme';
import { I18nProvider } from '@/lib/i18n';

describe('DynamicIsland click', () => {
  it('opens popover on click and renders AiChatPanel', async () => {
    // Mock setPointerCapture for jsdom
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};

    const mockEnvelope = {
      v: 1,
      updatedAt: new Date().toISOString(),
      conversations: [
        {
          id: 'conv-1',
          title: 'Test Conversation',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          messages: [
            {
              id: 'm-1',
              role: 'user',
              content: 'Hello Fliky',
              createdAt: new Date().toISOString(),
            },
            {
              id: 'm-2',
              role: 'assistant',
              content: 'Hello! How can I help?\n```action\n{"action": "toggle_doodles", "value": false}\n```',
              createdAt: new Date().toISOString(),
              responseMeta: {
                modelUsed: 'groq:openai/gpt-oss-20b',
                httpStatus: 200,
              },
            },
            {
              id: 'm-3',
              role: 'assistant',
              content: 'Something went wrong',
              isError: true,
              createdAt: new Date().toISOString(),
              responseMeta: {
                modelUsed: 'groq:openai/gpt-oss-20b',
                httpStatus: 503,
              },
            },
          ],
        },
      ],
    };
    window.localStorage.setItem('lp_flicky_chats_v1', JSON.stringify(mockEnvelope));

    const rootRoute = createRootRoute({
      component: () => (
        <ThemeProvider>
          <I18nProvider>
            <Outlet />
            <DynamicIsland />
          </I18nProvider>
        </ThemeProvider>
      ),
    });
    const indexRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: '/',
      component: () => <div>Home</div>,
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([indexRoute]),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    });

    await router.load();
    const { container } = render(<RouterProvider router={router} />);

    const btn = container.querySelector('.lp-island-fab-main');
    expect(btn).toBeTruthy();

    fireEvent.pointerDown(btn!, { clientX: 100, clientY: 100 });
    fireEvent.pointerUp(btn!, { clientX: 100, clientY: 100 });

    await waitFor(() => {
      expect(container.querySelector('.lp-island-popover')).toBeTruthy();
      expect(container.textContent).toContain('Retry');
    });

    const retryBtn = container.querySelector('.lp-ai-meta-btn');
    expect(retryBtn).toBeTruthy();
    // Clicking retry will trigger dispatchTurn, which checks preferredModel
    expect(() => fireEvent.click(retryBtn!)).not.toThrow();
  });
});
