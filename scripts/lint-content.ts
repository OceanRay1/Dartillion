/** Usage: npm run content:lint [-- --production] [-- --quiet] */
import { hasErrors, loadAndLint, printIssues } from './_shared';

const production = process.argv.includes('--production');
const { content, issues } = loadAndLint({ production });
console.log(`Linted ${content.prompts.length} prompt(s)${production ? ' (production rules)' : ''}.\n`);
printIssues(issues, { quietWarnings: process.argv.includes('--quiet') });
process.exit(hasErrors(issues) ? 1 : 0);
