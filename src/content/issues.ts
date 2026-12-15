export interface Issue {
  level: 'error' | 'warn';
  code: string;
  message: string;
  file?: string;
  promptId?: string;
  answerId?: string;
}

export function formatIssue(i: Issue): string {
  const where = [i.file, i.promptId, i.answerId].filter(Boolean).join(' › ');
  return `${i.level === 'error' ? 'ERROR' : 'warn '} [${i.code}] ${where ? `${where}: ` : ''}${i.message}`;
}

export const hasErrors = (issues: readonly Issue[]) => issues.some((i) => i.level === 'error');
