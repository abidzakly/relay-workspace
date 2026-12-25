import { describe, expect, it } from 'vitest';
import { isReadOnlyCommand, isReadOnlyTool } from './readOnlyTools';

describe('isReadOnlyCommand', () => {
  it.each([
    'ls -la',
    'cat README.md',
    'git log --oneline -5',
    'git status -s',
    'git diff main...HEAD -- src',
    'git branch',
    'git branch -a --contains abc123',
    'git tag -l "v0.*"',
    'git remote -v',
    'git config --get user.name',
    'rg "foo > bar" src',
    'grep -rn TODO . | head -20',
    'find . -name "*.ts" -not -path "./node_modules/*"',
    'ls 2>/dev/null',
    'cat a.txt 2>&1 | wc -l',
    'sed -n 1,20p file.ts',
    'gh pr view 3 --json state',
    'gh api repos/o/r/pulls',
    'node --version',
    'pnpm ls --depth 0',
    'FOO=1 git log',
    'cd src && ls',
  ])('reads: %s', (cmd) => {
    expect(isReadOnlyCommand(cmd)).toBe(true);
  });

  it.each([
    'rm -rf dist',
    'echo hi > out.txt',
    'cat a >> b',
    'ls &> list.txt',
    'sed -i s/a/b/ file',
    'find . -name "*.tmp" -delete',
    'find . -exec rm {} \\;',
    'git commit -m x',
    'git push',
    'git checkout -b feat/x',
    'git branch new-feature',
    'git branch -D old',
    'git tag v1.0.0',
    'git config user.name x',
    'ls; rm x',
    'cd src && rm x',
    'cat $(echo file)',
    'cat "`rm x`"',
    'npm install',
    'pnpm build',
    'node script.js',
    'python3 -c "import os"',
    'gh pr merge 3',
    'gh api -X POST repos/o/r/issues',
    'curl -o x https://example.com',
    'echo hi | tee out.txt',
    'sort -o sorted.txt list.txt',
  ])('changes: %s', (cmd) => {
    expect(isReadOnlyCommand(cmd)).toBe(false);
  });
});

describe('isReadOnlyTool', () => {
  it("lets Relay's own voice tools through, and only those", () => {
    expect(isReadOnlyTool('mcp__relay__mrs_list', {})).toBe(true);
    expect(isReadOnlyTool('mcp__relay__emulator_boot', {})).toBe(true);
    expect(isReadOnlyTool('mcp__relay__branch_run', {})).toBe(true);
    expect(isReadOnlyTool('mcp__relay__delete_everything', {})).toBe(false);
  });

  it('allows reading tools and questions, refuses edits', () => {
    expect(isReadOnlyTool('Read', {})).toBe(true);
    expect(isReadOnlyTool('WebFetch', {})).toBe(true);
    expect(isReadOnlyTool('AskUserQuestion', {})).toBe(true);
    expect(isReadOnlyTool('Edit', {})).toBe(false);
    expect(isReadOnlyTool('Write', {})).toBe(false);
    expect(isReadOnlyTool('NotebookEdit', {})).toBe(false);
  });

  it('reads Bash by its command', () => {
    expect(isReadOnlyTool('Bash', { command: 'git log' })).toBe(true);
    expect(isReadOnlyTool('Bash', { command: 'git push' })).toBe(false);
    expect(isReadOnlyTool('Bash', {})).toBe(false);
  });

  it('reads MCP tools by their name', () => {
    expect(isReadOnlyTool('mcp__notion_docs__list_docs', {})).toBe(true);
    expect(isReadOnlyTool('mcp__figma_bridge__get_node', {})).toBe(true);
    expect(isReadOnlyTool('mcp__meetings__schedule', {})).toBe(false);
    expect(isReadOnlyTool('mcp__figma_bridge__set_selection', {})).toBe(false);
  });
});
