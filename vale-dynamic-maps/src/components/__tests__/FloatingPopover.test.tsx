import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { getThemeTokens } from '../../theme/tokens';
import { computePopoverPosition, FloatingPopover } from '../FloatingPopover';
import {
  HOVER_CLOSE_DELAY_MS,
  HOVER_OPEN_DELAY_MS,
  PopoverProvider,
  usePopoverManager,
} from '../PopoverContext';

function makeRect(x: number, y: number, width = 120, height = 32): DOMRect {
  return {
    x,
    y,
    left: x,
    top: y,
    right: x + width,
    bottom: y + height,
    width,
    height,
    toJSON: () => ({}),
  } as DOMRect;
}

const Harness: React.FC = () => {
  const tokens = getThemeTokens('dark');
  const { activePopover, openPreview, scheduleClosePreview, cancelClosePreview, togglePin, closePopover } =
    usePopoverManager();

  return (
    <div data-testid="canvas-area">
      <button
        type="button"
        data-testid="trigger-a"
        data-vale-popover-trigger="pop-a"
        onMouseEnter={() => openPreview('pop-a', makeRect(200, 200))}
        onMouseLeave={() => scheduleClosePreview('pop-a')}
        onClick={() => togglePin('pop-a', makeRect(200, 200))}
      >
        Trigger A
      </button>

      <button
        type="button"
        data-testid="trigger-b"
        data-vale-popover-trigger="pop-b"
        onMouseEnter={() => openPreview('pop-b', makeRect(400, 200))}
        onMouseLeave={() => scheduleClosePreview('pop-b')}
        onClick={() => togglePin('pop-b', makeRect(400, 200))}
      >
        Trigger B
      </button>

      {activePopover && (
        <FloatingPopover
          id={activePopover.id}
          open
          mode={activePopover.mode}
          anchorRect={activePopover.anchorRect}
          title={`Popover ${activePopover.id}`}
          tokens={tokens}
          onClose={() => closePopover(activePopover.id)}
          onMouseEnter={() => cancelClosePreview(activePopover.id)}
          onMouseLeave={() => scheduleClosePreview(activePopover.id)}
        >
          <div>Conteúdo de {activePopover.id}</div>
        </FloatingPopover>
      )}
    </div>
  );
};

describe('FloatingPopover + PopoverProvider (Portal + Hover/Pin/Close)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('renders via ReactDOM.createPortal directly inside document.body and follows hover -> pin -> toggle/X/Esc/outside close', () => {
    const { container } = render(
      <PopoverProvider>
        <Harness />
      </PopoverProvider>
    );

    const triggerA = screen.getByTestId('trigger-a');

    // 1) Hover abre em modo preview após 120ms
    fireEvent.mouseEnter(triggerA);
    expect(screen.queryByRole('dialog')).toBeNull();

    act(() => {
      jest.advanceTimersByTime(HOVER_OPEN_DELAY_MS);
    });

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeTruthy();
    expect(dialog.getAttribute('data-popover-mode')).toBe('preview');
    // Prova de Portal: está em document.body e FORA do container do React Flow / trigger (imune ao scale())
    expect(document.body.contains(dialog)).toBe(true);
    expect(container.contains(dialog)).toBe(false);
    // Prova de escala real 1:1 e dimensionamento fluido
    const style = window.getComputedStyle(dialog);
    expect(style.position).toBe('fixed');
    expect(style.zIndex).toBe('9999');
    expect(style.transform).toBe('none');
    expect(style.minWidth).toBe('190px');
    expect(style.maxHeight).toBe('45vh');

    // 2) Mover cursor para o popover cancela o fechamento (ponte de 150ms sem piscar)
    fireEvent.mouseLeave(triggerA);
    act(() => {
      jest.advanceTimersByTime(80);
    });
    fireEvent.mouseEnter(dialog);
    act(() => {
      jest.advanceTimersByTime(HOVER_CLOSE_DELAY_MS + 50);
    });
    expect(screen.queryByRole('dialog')).not.toBeNull();

    // Sair do popover em modo preview fecha após 150ms
    fireEvent.mouseLeave(dialog);
    act(() => {
      jest.advanceTimersByTime(HOVER_CLOSE_DELAY_MS);
    });
    expect(screen.queryByRole('dialog')).toBeNull();

    // 3) Clique no gatilho fixa (pinned) — mouseLeave NÃO fecha
    fireEvent.click(triggerA);
    const pinnedDialog = screen.getByRole('dialog');
    expect(pinnedDialog.getAttribute('data-popover-mode')).toBe('pinned');
    expect(screen.getByText('FIXADO')).toBeTruthy();

    fireEvent.mouseLeave(triggerA);
    fireEvent.mouseLeave(pinnedDialog);
    act(() => {
      jest.advanceTimersByTime(500);
    });
    expect(screen.queryByRole('dialog')).not.toBeNull();

    // 4) Clicar novamente no mesmo gatilho fecha (toggle)
    fireEvent.click(triggerA);
    expect(screen.queryByRole('dialog')).toBeNull();

    // 5) Fixar novamente e fechar pelo botão X (XIcon)
    fireEvent.click(triggerA);
    expect(screen.queryByRole('dialog')).not.toBeNull();
    fireEvent.click(screen.getByLabelText('Fechar'));
    expect(screen.queryByRole('dialog')).toBeNull();

    // 6) Fixar novamente e fechar pela tecla Esc
    fireEvent.click(triggerA);
    expect(screen.queryByRole('dialog')).not.toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    // 7) Fixar novamente e transferir foco clicando em outro gatilho (Trigger B), depois fechar clicando fora
    fireEvent.click(triggerA);
    expect(screen.getByRole('dialog').getAttribute('data-popover-id')).toBe('pop-a');
    fireEvent.click(screen.getByTestId('trigger-b'));
    expect(screen.getByRole('dialog').getAttribute('data-popover-id')).toBe('pop-b');
    fireEvent.mouseDown(screen.getByTestId('canvas-area'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('automatically flips placement and clamps within 12px viewport margin', () => {
    // Próximo à borda inferior -> faz flip de bottom para top
    const flippedTop = computePopoverPosition({
      anchorRect: makeRect(500, 960, 120, 30),
      panelWidth: 340,
      panelHeight: 220,
      viewportWidth: 1280,
      viewportHeight: 1000,
      preferredPlacement: 'bottom',
    });
    expect(flippedTop.placement).toBe('top');
    expect(flippedTop.top).toBeGreaterThanOrEqual(12);
    expect(flippedTop.top + 220).toBeLessThanOrEqual(1000 - 12);

    // Próximo à borda direita -> faz flip de right para left e respeita clamp de 12px
    const flippedLeft = computePopoverPosition({
      anchorRect: makeRect(1180, 300, 80, 30),
      panelWidth: 340,
      panelHeight: 200,
      viewportWidth: 1280,
      viewportHeight: 900,
      preferredPlacement: 'right',
    });
    expect(flippedLeft.placement).toBe('left');
    expect(flippedLeft.left).toBeGreaterThanOrEqual(12);
    expect(flippedLeft.left + 340).toBeLessThanOrEqual(1280 - 12);
  });
});
