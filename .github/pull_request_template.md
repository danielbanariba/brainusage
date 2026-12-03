> **Write for the reviewer.** The description should read in a minute: what changes, why,
> and what to look at closely. No tables, no decorative sections, do not repeat what the
> diff already shows. If it does not fit in a few lines, the PR is too big: split it.
> Technical detail belongs in the issue or the commit message.
>
> **A diagram when it explains better than text.** For flows, execution order, or
> relationships between components, a diagram replaces paragraphs: include it instead of
> describing them in prose, not in addition.

## 📝 Description
<!-- Summary of the change in the commit template format -->
<!-- Example: :bug: fix(claude): send a claude-code user agent on the usage request -->

**Detailed context:**
<!-- What changes and why, in a few lines. Mention linked issues (Closes #123) -->

---

## 🧪 Technical Verification
- [ ] **Unit tests**: `bun test` passes.
- [ ] **KDE**: built and installed with `bash scripts/kde/install.sh`, restarted plasmashell, and checked the widget on the panel.
- [ ] **GNOME**: if `extension/` or `shared/` changed, packed with `bash scripts/gnome/pack.sh` and checked the extension, or the PR says it was not checked.
- [ ] **Qt 5 bundle**: shared code still bundles to ES2015 (`bash scripts/kde/pack.sh`) and avoids `globalThis` and `URLSearchParams`.
- [ ] **External APIs**: if a request to Claude or Codex changed, it was checked against the real endpoint.

---

## 📸 Attachments (Optional)
<!-- Screenshots of the panel or popup, or widget logs, if relevant -->
