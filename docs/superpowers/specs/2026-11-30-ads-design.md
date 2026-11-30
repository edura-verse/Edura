# Sponsored ads by plan (2026-11-30)

Owner decisions:

- Adsterra smart link `https://asiafilm.org/4/b9e1bc0845e32c7125895a7849eec22e` (ad id 32572271), the default for `ADSTERRA_SMART_LINK` in the web container (`infra/aws/host/compose.yml`). Setting it empty, or to anything not starting `https://`, means no ads anywhere (kill switch).
- **Basic:** an ad at most every 3 minutes. **Standard:** at most every 7.5 minutes (60% fewer). **Enterprise:** none. **Free trial:** none.
- Shown to every role, students included. The owner chose this knowing smart links can land on adult or scam offers.
- Trigger: clicking a feature in a top-menu dropdown. The ad shows before the page opens. Dashboard, account links, global search and Rahbar never trigger one.
- Never in front of `/quizzes`, `/fees` or `/admin/subscription`.
- Full screen, labelled "Advertisement". A small Skip button in the top-right corner (tap area kept at 44px: a hard-to-hit Skip creates accidental clicks, which Adsterra treats as invalid traffic). Tapping anywhere else opens the sponsor in a new tab (`rel="sponsored"`) and the feature opens in the current tab. Esc skips.
- The owner first asked for a mandatory click. Not built: Adsterra bans forced clicks.

As built: everything lives in the repo-root `ads/` folder (owner: one ads folder inside the project), a workspace package `@edura/ads`: `rules.ts` (timing rules + per-browser last-shown time in localStorage), `rules.test.ts`, `ad-interstitial.tsx`, `ads.css`. The web app depends on it (`transpilePackages` in `next.config.ts`; the web Dockerfile copies `ads/`). Outside it, only the hooks: the menu click in `topbar.tsx`, the config in `layout.tsx`, `trial` in `lib/session.ts`. The session plan gained `trial` (`currentPlan` in `billing.service.ts`). Guide: 3.8 "Ads and your plan".
