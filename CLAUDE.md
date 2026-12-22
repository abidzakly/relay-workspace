# CLAUDE.md

Project rules for Claude Code in this repository. See also [CONTRIBUTING.md](CONTRIBUTING.md).

## Git workflow: every new piece of work ships through a PR

Never commit straight to `main`. For each new piece of work (feature, fix, docs, chore):

1. Start from an up-to-date `main`: `git checkout main && git pull --ff-only`.
2. Create a branch named for the change: `feat/<topic>`, `fix/<topic>`, `docs/<topic>`, `chore/<topic>`. A fix for a
   reported bug uses `fix/<issue-number>-<topic>` (see below).
3. Commit with a sign-off (DCO, required by CONTRIBUTING.md): `git commit -s`. Use Conventional Commits
   (`feat(scope): summary`). One topic per commit and per PR; split unrelated changes into separate branches.
4. Push: `git push -u origin <branch>`.
5. Open a PR against `main`: `gh pr create --base main`. Say what changes for the person using Relay, and state
   plainly whether tests were run.
6. Merge it with a merge commit and delete the branch: `gh pr merge --merge --delete-branch`.
7. Return to `main` and pull before starting the next piece of work.

`main` is protected by a ruleset (pull requests only): no direct pushes and no force-pushes.

## Reported bugs: file a GitHub Issue first

When someone reports a bug, do not go straight to a fix. Record it as a GitHub Issue first, so the bug, its fix and
the commit stay linked in the repo's history. Then fix it right away.

1. Search for an existing Issue: `gh issue list --state open --search "<keywords>"`. If an open Issue already covers
   the bug, add the new details as a comment (`gh issue comment <n>`) and use that Issue.
2. Otherwise open one Issue per bug: `gh issue create --label bug`. Write it in English, following
   `.github/ISSUE_TEMPLATE/bug_report.md`: **What happens**, **Expected**, **Steps to reproduce**, **Where** (page,
   file) and **Cause** (if known). Give the user the Issue link.
3. Fix it on a branch `fix/<issue-number>-<topic>` (e.g. `fix/42-mr-push-stale-branch`) and follow the Git workflow
   above. Commit as `fix(scope): summary (#42)`.
4. Put `Fixes #<issue-number>` in the PR body. Merging the PR closes the Issue and links it to the commit.

Several bugs in one report get one Issue and one PR each. This applies to bugs only: features, docs and chores keep
the normal flow, with no Issue needed.

## UI text: English and Indonesian

The web app ships in English and Bahasa Indonesia (`react-i18next`, set in Settings → This browser → Appearance).
Every new or changed user-facing string in `apps/web` goes through it, never as a literal in a component:

1. Add the key to the right area file in `apps/web/src/i18n/locales/en/` (`nav`, `shell`, `palette`, `settings`,
   `overview`, …). For a new area, add a file in both `en/` and `id/` and register it in both `index.ts` files.
2. Add the Indonesian text under the same key in `apps/web/src/i18n/locales/id/`. Each `id` file is typed against its
   `en` twin, so `pnpm typecheck` fails when a key is missing or extra.
3. Use it with `const { t } = useTranslation()` and `t('area.key', { name })`. Use `<Trans>` when the text wraps
   markup. Use `_one` / `_other` keys with `count` for plurals. Indonesian gives both keys the same text.
4. Visible text, `aria-label`, `title` and `placeholder` all count.

Not translated: user content, AI output, and data from GitLab or Notion (card titles, statuses, repo names).
When you touch a page that still has English literals, move the strings you change into the locale files.

## Release notes: the in-app changelog

Every release ships its notes inside the app (`/changelog`, `apps/web/src/changelog/`). Before tagging `vX.Y.Z`:

1. Add `apps/web/src/changelog/notes/vX.Y.Z.en.md` and `vX.Y.Z.id.md` in the PR that prepares the release (the notes ship
   with the code they describe). Frontmatter: `version`, `date` (YYYY-MM-DD), `headline` (one short line, shown in the
   serif accent), and `edition` only in the company edition.
2. Body: an intro line, then `## Area` sections of `- **Lead:** text` bullets, and `## Update` (`## Cara memperbarui` in
   Indonesian) with the update command in a code block. Fixes go under `## Fixes` / `## Perbaikan`.
3. The GitHub release body is the English file without its frontmatter.
