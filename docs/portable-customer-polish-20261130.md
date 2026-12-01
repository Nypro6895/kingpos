# Portable customer polish — local only

Scope: Windows Portable, iPad browser and customer display. No deployment or native iOS/mobile redesign.

Gift controls remain bottom-left through customer steps. Rewards are contained in check-in content and points follow the matching visit identity. Service workspaces are transparent with readable selected labels; Saved tickets has white contrast. Customer wallet provides loading, empty, error/retry and populated feedback while retaining approval. Application update progress stays inside Settings and re-opening does not initiate another host update.

Validation: final-browser.log passed the Chromium 1900x1060 and WebKit 1194x834 / 834x1194 matrix. regression.log passed five existing glass, mobile-scope and update safety tests. Typecheck and targeted lint passed. final-build.log completed production build and offline assets. Evidence: artifacts/portable-polish-20261130.

Screenshots use real components with synthetic QA data and mocked network/Windows bridge. Update download is simulated. No real payment, gift approval, printing, installer download or physical iPad acceptance is established.
