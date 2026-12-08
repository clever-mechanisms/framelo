# Onboarding

Onboarding is a single Permissions page, shown on first launch and whenever recording needs permissions. It can be reopened from Settings. The Framelo logo sits above the title. The banner uses
`public/onboarding/banner.png` in `src/components/onboarding/OnboardingLayout.tsx`. It grows into the space left by the page’s content and shrinks to a minimum height in short windows. `scripts/make-readme-animations.sh` redraws it from a Framelo export of the README demo.
Permission controls and the final Start recording action live in
`src/components/onboarding/OnboardingPermissions.tsx`.
