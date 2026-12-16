import { TIERS } from '../../../src/engine/tiers';
import type { Climb } from '../climb';
import { FEEDBACK } from '../copy';
import { h } from '../ui/dom';
import type { Screen } from './types';

/** Read-in and answering share one screen so the input keeps focus between them. */
export function promptScreen(climb: Climb, onSubmitted: (input: string) => void): Screen {
  const index = climb.index;
  const prompt = climb.prompts[index]!;
  const total = climb.prompts.length;
  const seconds = Math.round(climb.answerMs / 1000);

  const pips = h('ol', { class: 'pips', 'aria-label': `Prompt ${index + 1} of ${total}` },
    ...climb.prompts.map((_, i) => {
      const r = climb.results[i];
      const tier = r && r.outcome.kind === 'accepted' ? r.outcome.tier : r ? 'timeout' : null;
      return h('li', {
        class: `pip${i === index ? ' pip--current' : ''}`,
        style: tier ? `--chip: var(--tier-${tier})` : null,
        'data-done': r ? 'true' : null,
      });
    }),
  );
  const clock = h('span', { class: 'clock', role: 'timer', 'aria-live': 'off' }, String(seconds));
  const blocks = Array.from({ length: seconds }, () => h('i'));
  const trail = h('div', { class: 'trail-timer', 'aria-hidden': 'true' }, ...blocks);
  const ready = h('span', { class: 'trail-timer__ready' }, 'Get ready');
  const timerWrap = h('div', { class: 'trail-timer__wrap' }, trail, ready);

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
  const go = h('button', { class: 'btn answer__go', type: 'submit' }, 'Go');

  // Typo fix shown inside the box: "novat cafe → Novack Café". Enter again
  // confirms; any edit cancels. The typed half is invisible and only there to
  // push the arrow past the text the input is already showing.
  const ghostTyped = h('span', { style: 'color: transparent' });
  const ghostFix = h('span', { class: 'answer__fix', style: 'color: var(--answer-fix, #2f7a4a); font-weight: 700' });
  const ghost = h('span', { class: 'answer__ghost', 'aria-hidden': 'true', style: 'display: none' }, ghostTyped, ghostFix);
  const feedback = h('p', { class: 'answer__feedback', id: 'answer-feedback', 'aria-live': 'polite' });
  const form = h('form', { class: 'answer', novalidate: true, autocomplete: 'off' },
    h('label', { class: 'sr-only', for: 'answer' }, 'Your answer'),
    input,
    ghost,
    go,
  );
  // Any edit drops the suggestion.
  input.addEventListener('input', () => climb.clearSuggestion());
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (climb.phase !== 'answering' || climb.submitting) return;
    const sug = climb.suggestion;
    onSubmitted(sug && sug.index === index ? sug.canonical : input.value);
  });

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
      whiteSpace: 'pre',
      overflow: 'hidden',
      pointerEvents: 'none',
      fontFamily: cs.fontFamily,
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      letterSpacing: cs.letterSpacing,
    });
  };

  const card = h('div', { class: 'frame prompt-card' },
    h('div', { class: 'prompt-card__top' }, pips, h('span', { class: 'prompt-card__count' }, `${index + 1} of ${total}`), clock),
    h('h1', { class: 'prompt-card__text', id: 'prompt-text' }, prompt.text),
    prompt.scope ? h('p', { class: 'prompt-card__scope' }, prompt.scope) : null,
    form,
    timerWrap,
    feedback,
  );
  const el = h('section', { class: 'screen screen--prompt', 'aria-labelledby': 'prompt-text' }, card);

  let lastWhole = -1;
  let lastFeedback: string | null = null;
  let lastSuggestion: Climb['suggestion'] = null;
  let announced5 = false;

  const refresh = () => {
    const answering = climb.phase === 'answering';
    card.dataset.phase = climb.phase;
    go.disabled = !answering || climb.submitting;
    go.replaceChildren(climb.submitting ? h('span', { class: 'loader loader--inline', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')) : 'Go');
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
      feedback.textContent = fb ? FEEDBACK[fb] : '';
      feedback.dataset.kind = fb ?? '';
      if (fb === 'miss' || fb === 'ambiguous') {
        form.classList.remove('shake');
        void form.offsetWidth; // restart the animation
        form.classList.add('shake');
        input.select();
      }
    }
  };

  const frame = (now: number) => {
    const left = climb.phase === 'answering' ? climb.timeLeft(now) : climb.answerMs;
    const whole = Math.ceil(left / 1000);
    const frac = (left % 1000) / 1000;
    if (whole !== lastWhole) {
      lastWhole = whole;
      clock.textContent = String(whole);
      blocks.forEach((b, i) => {
        b.dataset.state = i < whole - 1 ? 'full' : i === whole - 1 ? 'draining' : 'empty';
      });
      const low = climb.phase === 'answering' && whole <= 5;
      card.dataset.low = String(low);
      if (low && !announced5) {
        announced5 = true;
        clock.setAttribute('aria-label', '5 seconds left');
        const live = document.getElementById('live');
        if (live) live.textContent = '5 seconds left';
      }
    }
    const draining = blocks[whole - 1];
    if (draining) draining.style.setProperty('--fill', String(climb.phase === 'answering' ? frac || 1 : 1));
    // A slow answer is usually the judge looking at something new; say so.
    const since = climb.submittedAt;
    const checking = since !== null && now - since > 700;
    if (checking !== (feedback.dataset.kind === 'checking')) {
      if (checking) {
        feedback.textContent = 'New one? Checking it…';
        feedback.dataset.kind = 'checking';
      } else if (feedback.dataset.kind === 'checking') {
        feedback.textContent = '';
        feedback.dataset.kind = '';
        lastFeedback = null;
        refresh();
      }
    }
    ready.textContent = climb.phase === 'read_in' ? `Clock starts in ${Math.ceil(climb.readInLeft(now) / 1000)}` : '';
  };

  refresh();
  return {
    key: `prompt:${index}`,
    el,
    refresh,
    frame,
    focusTarget: () => input,
  };
}

export const tierColor = (tier: keyof typeof TIERS | 'timeout') => `var(--tier-${tier})`;
