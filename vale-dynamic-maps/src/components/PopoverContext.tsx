import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

export type PopoverMode = 'preview' | 'pinned';

export interface ActivePopoverState {
  id: string;
  mode: PopoverMode;
  anchorRect: DOMRect;
}

export interface PopoverActions {
  openPreview: (id: string, anchorRect: DOMRect) => void;
  scheduleClosePreview: (id: string) => void;
  cancelClosePreview: (id: string) => void;
  togglePin: (id: string, anchorRect: DOMRect) => void;
  closePopover: (id?: string) => void;
  closePreviewOnViewportMove: () => void;
}

export interface PopoverManager extends PopoverActions {
  activePopover: ActivePopoverState | null;
}

export const HOVER_OPEN_DELAY_MS = 120;
export const HOVER_CLOSE_DELAY_MS = 150;

const PopoverStateContext = createContext<ActivePopoverState | null>(null);
const PopoverActionsContext = createContext<PopoverActions | null>(null);

export const PopoverProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activePopover, setActivePopover] = useState<ActivePopoverState | null>(null);
  const activeRef = useRef<ActivePopoverState | null>(null);

  useEffect(() => {
    activeRef.current = activePopover;
  }, [activePopover]);

  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingOpenIdRef = useRef<string | null>(null);

  const clearTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    pendingOpenIdRef.current = null;
  }, []);

  useEffect(() => {
    return () => clearTimers();
  }, [clearTimers]);

  const closePopover = useCallback(
    (id?: string) => {
      clearTimers();
      setActivePopover((prev) => {
        if (!prev) {
          return null;
        }
        if (id && prev.id !== id) {
          return prev;
        }
        return null;
      });
    },
    [clearTimers]
  );

  const openPreview = useCallback((id: string, anchorRect: DOMRect) => {
    const curr = activeRef.current;

    // Se houver outro popover FIXADO na tela, hover em elementos aleatórios não rouba o foco
    if (curr && curr.mode === 'pinned' && curr.id !== id) {
      return;
    }

    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }

    if (curr && curr.id === id) {
      // Mantém a âncora original onde foi aberto (não desloca seguindo o mouse)
      return;
    }

    if (openTimerRef.current !== null) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }

    pendingOpenIdRef.current = id;
    openTimerRef.current = setTimeout(() => {
      openTimerRef.current = null;
      pendingOpenIdRef.current = null;
      const latest = activeRef.current;
      if (latest && latest.mode === 'pinned' && latest.id !== id) {
        return;
      }
      setActivePopover({ id, mode: 'preview', anchorRect });
    }, HOVER_OPEN_DELAY_MS);
  }, []);

  const scheduleClosePreview = useCallback((id: string) => {
    if (pendingOpenIdRef.current === id && openTimerRef.current !== null) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
      pendingOpenIdRef.current = null;
    }

    const curr = activeRef.current;
    if (!curr || curr.id !== id || curr.mode === 'pinned') {
      return;
    }

    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
    }

    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      setActivePopover((prev) => (prev && prev.id === id && prev.mode === 'preview' ? null : prev));
    }, HOVER_CLOSE_DELAY_MS);
  }, []);

  const cancelClosePreview = useCallback((id: string) => {
    const curr = activeRef.current;
    if (curr && curr.id === id && closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const togglePin = useCallback(
    (id: string, anchorRect: DOMRect) => {
      clearTimers();
      setActivePopover((prev) => {
        if (prev && prev.id === id && prev.mode === 'pinned') {
          return null;
        }
        return { id, mode: 'pinned', anchorRect };
      });
    },
    [clearTimers]
  );

  const closePreviewOnViewportMove = useCallback(() => {
    if (openTimerRef.current !== null) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
      pendingOpenIdRef.current = null;
    }
    setActivePopover((prev) => (prev && prev.mode === 'preview' ? null : prev));
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && activeRef.current) {
        closePopover();
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      if (!activeRef.current) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (!target) {
        closePopover();
        return;
      }
      if (
        target.closest('[data-vale-popover-panel="true"]') ||
        target.closest('[data-vale-popover-trigger]')
      ) {
        return;
      }
      closePopover();
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [closePopover]);

  const actions = useMemo<PopoverActions>(
    () => ({
      openPreview,
      scheduleClosePreview,
      cancelClosePreview,
      togglePin,
      closePopover,
      closePreviewOnViewportMove,
    }),
    [
      openPreview,
      scheduleClosePreview,
      cancelClosePreview,
      togglePin,
      closePopover,
      closePreviewOnViewportMove,
    ]
  );

  return (
    <PopoverActionsContext.Provider value={actions}>
      <PopoverStateContext.Provider value={activePopover}>{children}</PopoverStateContext.Provider>
    </PopoverActionsContext.Provider>
  );
};

/**
 * Ações referencialmente estáveis (nunca disparam re-render nos 40+ nós/arestas ao fazer hover).
 */
export function usePopoverActions(): PopoverActions {
  const ctx = useContext(PopoverActionsContext);
  if (!ctx) {
    throw new Error('usePopoverActions must be used inside PopoverProvider');
  }
  return ctx;
}

export function usePopoverState(): ActivePopoverState | null {
  return useContext(PopoverStateContext);
}

export function usePopoverManager(): PopoverManager {
  const actions = usePopoverActions();
  const activePopover = usePopoverState();
  return useMemo(() => ({ ...actions, activePopover }), [actions, activePopover]);
}
