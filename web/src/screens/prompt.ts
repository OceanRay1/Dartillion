import { TIERS } from '../../../src/engine/tiers';
import type { Climb } from '../climb';
import { FEEDBACK, missLine } from '../copy';
import type { Effects } from '../effects';
import { h } from '../ui/dom';
import type { Screen } from './types';

/** On the first prompt the sign waits for the camera to finish panning down. */
const FIRST_DROP_DELAY_MS = 450;

/**
 * The prompt sign: hangs on ropes in the middle of the screen, drops in at
 * the start of each prompt, and swings when an answer misses. Read-in and
 * answering share one screen so the input keeps focus between them.
 */
export function promptScreen(climb: Climb, onSubmitted: (input: string) => void, fx: Effects): Screen {
  const index = climb.index;
  const prompt = climb.prompts[index]!;
  const total = climb.prompts.length;
  const seconds = Math.round(climb.answerMs / 1000);

  const clock = h('span', { class: 'clock', role: 'timer', 'aria-live': 'off' }, String(seconds));
  const fill = h('i', { class: 'timer__fill' });
  const ready = h('span', { class: 'timer__ready' });
  const timer = h('div', { class: 'timer', 'aria-hidden': 'true' }, h('span', { class: 'timer__lamp' }), h('span', { class: 'timer__track' }, fill, ready));

  const input = h('input', {
    class: 'answer__input',
    id: 'answer',
    type: 'text',
    name: 'answer',
    autocomplete: 'off',
    autocapitalize: 'none',
    autocorrect: 'off',
    spellcheck: 'false',
    enterkeyhint: 'go',
    maxlength: '60',
    size: '1',
    'aria-describedby': 'answer-feedback',
    placeholder: 'Type an answer',
  });
  const go = h('button', { class: 'btn answer__go', type: 'submit' }, 'Climb');

  // Typo fix shown inside the box: "novat cafe → Novack Café". Enter again
  // confirms; any edit cancels. The typed half is invisible and only there to
  // push the arrow past the text the input is already showing.
  const ghostTyped = h('span', { style: 'color: transparent' });
  const ghostFix = h('span', { class: 'answer__fix' });
  const ghost = h('span', { class: 'answer__ghost', 'aria-hidden': 'true', style: 'display: none' }, ghostTyped, ghostFix);
  const feedback = h('p', { class: 'answer__feedback', id: 'answer-feedback', 'aria-live': 'polite' });
  const form = h('form', { class: 'answer', novalidate: true, autocomplete: 'off' },
    h('label', { class: 'sr-only', for: 'answer' }, 'Your answer'),
    input,
    ghost,
    go,
  );

  // A short hint under the prompt; the full rule is one tap away.
  const scopeText = prompt.scope ?? '';
  const scope = h('p', { class: 'prompt-card__scope', id: `scope-${index}` }, scopeText);
  let hintEl: HTMLElement | null = null;
  if (prompt.hint && scopeText) {
    const toggle = h('button', { class: 'hint', type: 'button', 'aria-expanded': 'false', 'aria-controls': `scope-${index}` },
      h('b', { 'aria-hidden': 'true' }, 'i'), prompt.hint);
    scope.hidden = true;
    toggle.addEventListener('click', () => {
      const open = scope.hidden;
      scope.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      input.focus({ preventScroll: true });
    });
    hintEl = toggle;
  } else if (prompt.hint) {
    hintEl = h('p', { class: 'hint hint--static' }, prompt.hint);
  }

  let lastInput = '';
  input.addEventListener('input', () => climb.clearSuggestion());
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (climb.phase !== 'answering' || climb.submitting) return;
    const sug = climb.suggestion;
    lastInput = input.value;
    onSubmitted(sug && sug.index === index ? sug.canonical : input.value);
  });

  const card = h('div', { class: 'prompt-card' },
    h('p', { class: 'sr-only' }, `Prompt ${index + 1} of ${total}`),
    h('h1', { class: 'prompt-card__text', id: 'prompt-text' }, prompt.text),
    hintEl,
    scopeText && !hintEl ? scope : null,
    hintEl && scopeText ? scope : null,
    form,
    h('div', { class: 'timer-row' }, timer, clock),
  );
  // Typing into the sign knocks it a pixel, with a soft wood tap.
  input.addEventListener('keydown', (e) => {
    if (e.key.length !== 1 && e.key !== 'Backspace') return;
    card.classList.remove('knock');
    void card.offsetWidth;
    card.classList.add('knock');
    fx.key();
  });

  const hang = h('div', { class: `sign-hang${index === 0 ? ' sign-hang--first' : ''}` }, card);
  const el = h('section', { class: 'screen screen--prompt', 'aria-labelledby': 'prompt-text' }, hang, feedback);
  const dropDelay = index === 0 ? FIRST_DROP_DELAY_MS : 0;
  const thud = setTimeout(() => fx.thud(), dropDelay + 420);

  /** Lays the ghost text over the input, matching its font and padding. */
  const placeGhost = () => {
    if (getComputedStyle(form).position === 'static') form.style.position = 'relative';
    const cs = getComputedStyle(input);
    const left = parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth);
    const right = parseFloat(cs.paddingRight) + parseFloat(cs.borderRightWidth);
    Object.assign(ghost.style, {
      position: 'absolute',
      left: `${input.offsetLeft + left}px`,
      top: `${input.offsetTop}px`,
      width: `${Math.max(0, input.offsetWidth - left - right)}px`,
      height: `${input.offsetHeight}px`,
      display: 'flex',
      alignItems: 'center',
      justifyContent: cs.textAlign === 'center' ? 'center' : 'flex-start',
      whiteSpace: 'pre',
      overflow: 'hidden',
      pointerEvents: 'none',
      fontFamily: cs.fontFamily,
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      letterSpacing: cs.letterSpacing,
    });
  };

  let lastWhole = -1;
  let lastFeedback: string | null = null;
  let lastSuggestion: Climb['suggestion'] = null;
  let announced5 = false;

  const showFeedback = (kind: string, text: string, tone: 'miss' | 'info') => {
    feedback.dataset.kind = kind;
    feedback.dataset.tone = tone;
    feedback.replaceChildren(...(kind === 'miss' ? [h('b', {}, FEEDBACK.miss), ' ', text] : [text]));
    feedback.classList.remove('is-on');
    void feedback.offsetWidth;
    feedback.classList.add('is-on');
  };

  const refresh = () => {
    const answering = climb.phase === 'answering';
    card.dataset.phase = climb.phase;
    go.disabled = !answering || climb.submitting;
    go.replaceChildren(climb.submitting ? h('span', { class: 'loader loader--inline', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')) : 'Climb');
    go.setAttribute('aria-label', climb.submitting ? 'Checking' : 'Submit answer');
    const sug = climb.suggestion && climb.suggestion.index === index ? climb.suggestion : null;
    if (sug !== lastSuggestion) {
      lastSuggestion = sug;
      if (sug) {
        ghostTyped.textContent = input.value;
        ghostFix.textContent = `  →  ${sug.canonical}`;
        placeGhost();
        const live = document.getElementById('live');
        if (live) live.textContent = `${sug.typed} will be read as ${sug.canonical}. Press Enter again to confirm, or edit it.`;
      } else {
        ghost.style.display = 'none';
      }
    }
    const fb = climb.feedback;
    if (fb !== lastFeedback) {
      lastFeedback = fb;
      if (!fb) {
        feedback.textContent = '';
        feedback.dataset.kind = '';
        feedback.classList.remove('is-on');
      } else if (fb === 'miss') {
        showFeedback('miss', missLine(lastInput), 'miss');
      } else {
        showFeedback(fb, FEEDBACK[fb], fb === 'ambiguous' || fb === 'invalid' ? 'info' : 'miss');
      }
      if (fb === 'miss' || fb === 'ambiguous') {
        hang.classList.remove('swing');
        void hang.offsetWidth;
        hang.classList.add('swing');
        input.select();
      }
    }
  };

  const frame = (now: number) => {
    const left = climb.phase === 'answering' ? climb.timeLeft(now) : climb.answerMs;
    const whole = Math.ceil(left / 1000);
    fill.style.transform = `scaleX(${Math.max(0, left / climb.answerMs)})`;
    if (whole !== lastWhole) {
      lastWhole = whole;
      clock.textContent = String(whole);
      const low = climb.phase === 'answering' && whole <= 5;
      card.dataset.low = String(low);
      if (low && !announced5) {
        announced5 = true;
        clock.setAttribute('aria-label', '5 seconds left');
        const live = document.getElementById('live');
        if (live) live.textContent = '5 seconds left';
      }
    }
    // A slow answer is usually the judge looking at something new; say so.
    const since = climb.submittedAt;
    const checking = since !== null && now - since > 700;
    if (checking !== (feedback.dataset.kind === 'checking')) {
      if (checking) {
        showFeedback('checking', 'New one? Checking it…', 'info');
      } else if (feedback.dataset.kind === 'checking') {
        feedback.textContent = '';
        feedback.dataset.kind = '';
        feedback.classList.remove('is-on');
        lastFeedback = null;
        refresh();
      }
    }
    ready.textContent = climb.phase === 'read_in' ? `Clock starts in ${Math.max(1, Math.ceil(climb.readInLeft(now) / 1000))}` : '';
  };

  refresh();
  return {
    key: `prompt:${index}`,
    el,
    refresh,
    frame,
    focusTarget: () => input,
    destroy: () => clearTimeout(thud),
  };
}

export const tierColor = (tier: keyof typeof TIERS | 'timeout') => `var(--tier-${tier})`;
