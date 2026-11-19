---
covers:
  - src/variables/**
  - src/pages/variables.ts
  - src/dashboard/variables.ts
docs:
  - README.md
---

# Variables

The owner lists each environment's variables and the ones its services lack, replaces a secret that is never shown again, and has the cloud set the values it can decide.

## Journeys

- `variables-and-secret`, "the owner reads each environment's variables and replaces a secret it never sees again": the warning about hardcoded secrets in the playground; wired, plain, secret and overridden rows; the environments banner narrowing the table; **Set value** replacing `STRIPE_SECRET_KEY`; the mock holding the new value; **Add variable**; and no answer and no console message carrying the secret.

## How to get to it (owner POV)

- **Variables** in the sidebar, an environment, **Set value**.

## Driving it

```bash
pnpm e2e --grep variables-and-secret
```

## Gotchas

- The values the cloud can decide (`Set N values on`) are driven by `src/test/integration/variables-decided.test.ts`, not by a journey.
- `GET /__mock/variables` shows secret values; it is the mock's view, never the module's.
