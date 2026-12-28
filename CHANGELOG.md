# Changelog

## v0.9.0

[compare changes](https://github.com/AntelopeJS/dms-antelope-cloud/compare/v0.8.0...v0.9.0)

### 🚀 Enhancements

- Move to dms 0.34, with the corrections of the review ([#218](https://github.com/AntelopeJS/dms-antelope-cloud/pull/218))

### 🔥 Performance

- **ci:** Stop waiting a second per sign-in in the backend tests ([#183](https://github.com/AntelopeJS/dms-antelope-cloud/pull/183))
- **ci:** Run every e2e journey in four shards cut by recorded time ([#185](https://github.com/AntelopeJS/dms-antelope-cloud/pull/185))
- **logs:** Open a log stream sooner ([#187](https://github.com/AntelopeJS/dms-antelope-cloud/pull/187))
- **deployments:** Stop paging once the opened deployment is found ([#188](https://github.com/AntelopeJS/dms-antelope-cloud/pull/188))
- **deployments:** Read one page per publish-steps poll ([#191](https://github.com/AntelopeJS/dms-antelope-cloud/pull/191))
- **setup:** Read a project once to plan its environments ([#194](https://github.com/AntelopeJS/dms-antelope-cloud/pull/194))
- **resources:** Read only the project and the plan for the publish note ([#195](https://github.com/AntelopeJS/dms-antelope-cloud/pull/195))
- **deployments:** Read a deployment beside its services' histories ([#196](https://github.com/AntelopeJS/dms-antelope-cloud/pull/196))
- **variables:** Open the Add and Remove dialogs on two requests ([#198](https://github.com/AntelopeJS/dms-antelope-cloud/pull/198))
- **environments:** Rest while the browser tab is hidden ([#199](https://github.com/AntelopeJS/dms-antelope-cloud/pull/199))
- **setup:** Read the project beside what its environments lack ([#203](https://github.com/AntelopeJS/dms-antelope-cloud/pull/203))
- **publishing:** Stop reading the Cloud steps in a hidden tab ([#200](https://github.com/AntelopeJS/dms-antelope-cloud/pull/200))
- **publishing:** Poll the publish chip without the environments ([#202](https://github.com/AntelopeJS/dms-antelope-cloud/pull/202))
- **environments:** Take the app's volume from the settings already read ([#201](https://github.com/AntelopeJS/dms-antelope-cloud/pull/201))
- **deployments:** Read the history beside the environments ([#205](https://github.com/AntelopeJS/dms-antelope-cloud/pull/205))
- **variables:** Load the project config beside the AntelopeJS Cloud reads ([#206](https://github.com/AntelopeJS/dms-antelope-cloud/pull/206))
- **setup:** Load the project config beside the AntelopeJS Cloud reads ([#207](https://github.com/AntelopeJS/dms-antelope-cloud/pull/207))
- **versions:** Stop reading the commits no version page shows ([#192](https://github.com/AntelopeJS/dms-antelope-cloud/pull/192))
- **logs:** Close the log stream of a tab hidden for 5 minutes ([#204](https://github.com/AntelopeJS/dms-antelope-cloud/pull/204))
- **deployments:** Share one read between the table's four lists ([#193](https://github.com/AntelopeJS/dms-antelope-cloud/pull/193))
- **environments:** Read the settings of the services beside their databases ([#214](https://github.com/AntelopeJS/dms-antelope-cloud/pull/214))
- **environments:** Stop the table rereading while the sign-in is refused ([#213](https://github.com/AntelopeJS/dms-antelope-cloud/pull/213))
- **pages:** Share one read between the blocks of Resources, Variables and setup ([#215](https://github.com/AntelopeJS/dms-antelope-cloud/pull/215))
- **git:** Stop a page waiting past 10 s for a hanging origin ([#216](https://github.com/AntelopeJS/dms-antelope-cloud/pull/216))

### 🩹 Fixes

- Correct 43 defects found in a review of the module ([#184](https://github.com/AntelopeJS/dms-antelope-cloud/pull/184))
- Keep sessions, setup plans and shared secrets through concurrent runs ([#186](https://github.com/AntelopeJS/dms-antelope-cloud/pull/186))
- **deployments:** Apply the mode of each filter the table sends ([#208](https://github.com/AntelopeJS/dms-antelope-cloud/pull/208))
- **resources:** Say AntelopeJS Cloud refused an apply or a rollback ([#209](https://github.com/AntelopeJS/dms-antelope-cloud/pull/209))
- **setup:** Leave no half-written secret and no silently skipped first build ([#210](https://github.com/AntelopeJS/dms-antelope-cloud/pull/210))
- **pages:** Show a new environment at once, and give true advice and time left ([#211](https://github.com/AntelopeJS/dms-antelope-cloud/pull/211))

### 📦 Build

- **deps:** Update the AntelopeJS module locks ([#182](https://github.com/AntelopeJS/dms-antelope-cloud/pull/182))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/core to v1.27.1 ([#181](https://github.com/AntelopeJS/dms-antelope-cloud/pull/181))
- **deps:** Update non-major dependencies ([#190](https://github.com/AntelopeJS/dms-antelope-cloud/pull/190))
- **deps:** Update dependency @antelopejs/interface-api to v0.4.2 ([#189](https://github.com/AntelopeJS/dms-antelope-cloud/pull/189))
- **deps:** Update pnpm to v10.34.10 ([#197](https://github.com/AntelopeJS/dms-antelope-cloud/pull/197))

### ✅ Tests

- **mock:** Give a pushed commit's deployment its environment's id and branch ([#212](https://github.com/AntelopeJS/dms-antelope-cloud/pull/212))
- Purge duplicate tests, clock waits and a leak between tests ([#217](https://github.com/AntelopeJS/dms-antelope-cloud/pull/217))

#### ⚠️ Breaking Changes

- Move to dms 0.34, with the corrections of the review ([#218](https://github.com/AntelopeJS/dms-antelope-cloud/pull/218))

### ❤️ Contributors

- Antony Rizzitelli

## v0.8.0

[compare changes](https://github.com/AntelopeJS/dms-antelope-cloud/compare/v0.7.1...v0.8.0)

### 🚀 Enhancements

- Run on dms 0.33.0 and interface-dms 0.23.0 ([#180](https://github.com/AntelopeJS/dms-antelope-cloud/pull/180))

### 🩹 Fixes

- Keep connections, copied environments and log lines in step with their workspace ([#179](https://github.com/AntelopeJS/dms-antelope-cloud/pull/179))

### 📖 Documentation

- Merge the guide into five pages ([#176](https://github.com/AntelopeJS/dms-antelope-cloud/pull/176))

### 🏡 Chore

- **deps:** Run the playground and the tests on mongodb 1.10 ([#178](https://github.com/AntelopeJS/dms-antelope-cloud/pull/178))

#### ⚠️ Breaking Changes

- Run on dms 0.33.0 and interface-dms 0.23.0 ([#180](https://github.com/AntelopeJS/dms-antelope-cloud/pull/180))

### ❤️ Contributors

- Antony Rizzitelli

## v0.7.1

[compare changes](https://github.com/AntelopeJS/dms-antelope-cloud/compare/v0.7.0...v0.7.1)

### 🔥 Performance

- **connection:** Show the page without waiting for the cloud API ([#175](https://github.com/AntelopeJS/dms-antelope-cloud/pull/175))

### ❤️ Contributors

- Antony Rizzitelli

## v0.7.0

[compare changes](https://github.com/AntelopeJS/dms-antelope-cloud/compare/v0.6.0...v0.7.0)

### 🚀 Enhancements

- Run on dms 0.32.0 and interface-dms 0.22.0 ([#174](https://github.com/AntelopeJS/dms-antelope-cloud/pull/174))

### 🔥 Performance

- **git:** Read the unpublished changes with 7 git processes, not 12 ([#169](https://github.com/AntelopeJS/dms-antelope-cloud/pull/169))
- **publish:** Read the publish summary once per page load ([#172](https://github.com/AntelopeJS/dms-antelope-cloud/pull/172))

### 📦 Build

- **deps:** Update the AntelopeJS module locks ([#155](https://github.com/AntelopeJS/dms-antelope-cloud/pull/155))
- **deps:** Update the AntelopeJS module locks ([#159](https://github.com/AntelopeJS/dms-antelope-cloud/pull/159))
- **deps:** Update the AntelopeJS module locks ([#161](https://github.com/AntelopeJS/dms-antelope-cloud/pull/161))
- **deps:** Update the AntelopeJS module locks ([#163](https://github.com/AntelopeJS/dms-antelope-cloud/pull/163))
- **deps:** Update the AntelopeJS module locks ([#166](https://github.com/AntelopeJS/dms-antelope-cloud/pull/166))
- Compile and type-check with TypeScript 7 ([#167](https://github.com/AntelopeJS/dms-antelope-cloud/pull/167), [#168](https://github.com/AntelopeJS/dms-antelope-cloud/pull/168))
- **deps:** Update the AntelopeJS module locks ([#171](https://github.com/AntelopeJS/dms-antelope-cloud/pull/171))
- **deps:** Update the AntelopeJS module locks ([#173](https://github.com/AntelopeJS/dms-antelope-cloud/pull/173))

### 🏡 Chore

- **deps:** Update axllent/mailpit docker tag to v1.35 ([#154](https://github.com/AntelopeJS/dms-antelope-cloud/pull/154))
- **deps:** Update antelopejs packages ([#153](https://github.com/AntelopeJS/dms-antelope-cloud/pull/153))
- Design systems that restyle shape, type, shell and charts, with… ([#158](https://github.com/AntelopeJS/dms-antelope-cloud/pull/158))
- **deps:** Update antelopejs packages ([#160](https://github.com/AntelopeJS/dms-antelope-cloud/pull/160))
- **deps:** Update antelopejs packages ([#162](https://github.com/AntelopeJS/dms-antelope-cloud/pull/162))
- **deps:** Update antelopejs packages ([#165](https://github.com/AntelopeJS/dms-antelope-cloud/pull/165))
- **deps:** Update antelopejs packages ([#170](https://github.com/AntelopeJS/dms-antelope-cloud/pull/170))

#### ⚠️ Breaking Changes

- Run on dms 0.32.0 and interface-dms 0.22.0 ([#174](https://github.com/AntelopeJS/dms-antelope-cloud/pull/174))

### ❤️ Contributors

- Antony Rizzitelli

## v0.6.0

[compare changes](https://github.com/AntelopeJS/dms-antelope-cloud/compare/v0.5.0...v0.6.0)

### 🩹 Fixes

- **frontend:** Poll the publish summary only while signed in ([#150](https://github.com/AntelopeJS/dms-antelope-cloud/pull/150))
- **deps:** Update antelopejs packages ([#151](https://github.com/AntelopeJS/dms-antelope-cloud/pull/151))

### 📦 Build

- **deps:** Update the AntelopeJS module locks ([#149](https://github.com/AntelopeJS/dms-antelope-cloud/pull/149))
- **deps:** Update the AntelopeJS module locks ([#152](https://github.com/AntelopeJS/dms-antelope-cloud/pull/152))

### ❤️ Contributors

- Antony Rizzitelli

## v0.5.0

[compare changes](https://github.com/AntelopeJS/dms-antelope-cloud/compare/v0.4.0...v0.5.0)

### 🩹 Fixes

- **deps:** Move to interface-dms 0.21 and dms 0.31 ([#147](https://github.com/AntelopeJS/dms-antelope-cloud/pull/147), [#148](https://github.com/AntelopeJS/dms-antelope-cloud/pull/148))

### 📦 Build

- **deps:** Update the AntelopeJS module locks ([#146](https://github.com/AntelopeJS/dms-antelope-cloud/pull/146))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/tooling-configs to v0.11.9 ([#144](https://github.com/AntelopeJS/dms-antelope-cloud/pull/144))
- **deps:** Update dependency @types/node to ^24.19.5 ([#145](https://github.com/AntelopeJS/dms-antelope-cloud/pull/145))

### ❤️ Contributors

- Antony Rizzitelli

## v0.4.0

[compare changes](https://github.com/AntelopeJS/dms-antelope-cloud/compare/v0.3.1...v0.4.0)

### 🩹 Fixes

- **deps:** Move to core ~1.26.0 and the releases of the day ([#142](https://github.com/AntelopeJS/dms-antelope-cloud/pull/142), [#143](https://github.com/AntelopeJS/dms-antelope-cloud/pull/143))

### ❤️ Contributors

- Antony Rizzitelli

## v0.3.1

[compare changes](https://github.com/AntelopeJS/dms-antelope-cloud/compare/v0.3.0...v0.3.1)

### 🩹 Fixes

- **connection:** Erase the user a sign-in names when the user is deleted ([#140](https://github.com/AntelopeJS/dms-antelope-cloud/pull/140))
- Take a local DMS on PostgreSQL from sign-in to a running Production ([#134](https://github.com/AntelopeJS/dms-antelope-cloud/pull/134))

### 📖 Documentation

- Quote the current ^0.3.0 range in the installation guide ([#139](https://github.com/AntelopeJS/dms-antelope-cloud/pull/139))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/tooling-configs to v0.11.8 ([#135](https://github.com/AntelopeJS/dms-antelope-cloud/pull/135))

### ❤️ Contributors

- Antony Rizzitelli
- dada-sudo

## v0.3.0

[compare changes](https://github.com/AntelopeJS/dms-antelope-cloud/compare/v0.2.0...v0.3.0)

### 🩹 Fixes

- **deps:** Update antelopejs packages ([#136](https://github.com/AntelopeJS/dms-antelope-cloud/pull/136))
- **deps:** Update interface-dms to ~0.19.0 and dms to ~0.28.0 ([#137](https://github.com/AntelopeJS/dms-antelope-cloud/pull/137))

### 📦 Build

- **deps:** Move to tooling-configs 0.11.0, whose Knip preset checks frontend-vue ([#131](https://github.com/AntelopeJS/dms-antelope-cloud/pull/131))
- **deps:** Depend on the stable tooling-configs 0.11.1 ([#132](https://github.com/AntelopeJS/dms-antelope-cloud/pull/132))

### 🏡 Chore

- **deps:** Accept @antelopejs/nodemailer ^0.0.17 in the playground ([#130](https://github.com/AntelopeJS/dms-antelope-cloud/pull/130))
- **deps:** Update antelopejs packages ([#133](https://github.com/AntelopeJS/dms-antelope-cloud/pull/133))

### ❤️ Contributors

- Antony Rizzitelli

## v0.2.0

[compare changes](https://github.com/AntelopeJS/dms-antelope-cloud/compare/v0.1.4...v0.2.0)

### 📦 Build

- **deps:** Update the AntelopeJS module locks ([#112](https://github.com/AntelopeJS/dms-antelope-cloud/pull/112))
- **deps:** Update tooling-configs to 0.10.20 ([#113](https://github.com/AntelopeJS/dms-antelope-cloud/pull/113))
- **deps:** Update tooling-configs to 0.10.21 ([#114](https://github.com/AntelopeJS/dms-antelope-cloud/pull/114))
- **deps:** Update the AntelopeJS module locks ([#118](https://github.com/AntelopeJS/dms-antelope-cloud/pull/118))
- **deps:** Update the AntelopeJS module locks ([#124](https://github.com/AntelopeJS/dms-antelope-cloud/pull/124))
- **deps:** Update the AntelopeJS module locks ([#127](https://github.com/AntelopeJS/dms-antelope-cloud/pull/127))
- **deps:** Pin the stable AntelopeJS releases in place of the -next previews ([fc06c3d](https://github.com/AntelopeJS/dms-antelope-cloud/commit/fc06c3dbf281f51fa6140e9f1330b03abe4ab6b6))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#110](https://github.com/AntelopeJS/dms-antelope-cloud/pull/110))
- **deps:** Update dependency @antelopejs/tooling-configs to v0.10.22 ([#116](https://github.com/AntelopeJS/dms-antelope-cloud/pull/116))
- **deps:** Update non-major dependencies ([#126](https://github.com/AntelopeJS/dms-antelope-cloud/pull/126))
- Promote work/2026-12-04-design-system-rollout-land-alessaloisio-63196624 to main ([#117](https://github.com/AntelopeJS/dms-antelope-cloud/pull/117))

### ❤️ Contributors

- Antony Rizzitelli

## v0.1.4

[compare changes](https://github.com/AntelopeJS/dms-antelope-cloud/compare/v0.1.3...v0.1.4)

### 📦 Build

- **deps:** Update the AntelopeJS module locks ([#108](https://github.com/AntelopeJS/dms-antelope-cloud/pull/108))
- **deps:** Update the AntelopeJS module locks ([#109](https://github.com/AntelopeJS/dms-antelope-cloud/pull/109))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/tooling-configs to v0.10.19 ([#95](https://github.com/AntelopeJS/dms-antelope-cloud/pull/95))
- **deps:** Update antelopejs packages ([#107](https://github.com/AntelopeJS/dms-antelope-cloud/pull/107))

## v0.1.3

[compare changes](https://github.com/AntelopeJS/dms-antelope-cloud/compare/v0.1.2...v0.1.3)

### 🚀 Enhancements

- **resources:** Name the alternative Cloud offers for an unavailable resource ([#104](https://github.com/AntelopeJS/dms-antelope-cloud/pull/104))

### 🩹 Fixes

- **test:** Retry the temporary repository removal so it cannot race a git child ([#106](https://github.com/AntelopeJS/dms-antelope-cloud/pull/106))

### 📖 Documentation

- Rewrite the README to the module layout and move the guide to docs/ ([#103](https://github.com/AntelopeJS/dms-antelope-cloud/pull/103))

### 📦 Build

- **deps:** Update the AntelopeJS module locks ([#102](https://github.com/AntelopeJS/dms-antelope-cloud/pull/102))
- **deps:** Update the AntelopeJS module locks ([#105](https://github.com/AntelopeJS/dms-antelope-cloud/pull/105))

### ❤️ Contributors

- Antony Rizzitelli

## v0.1.2

[compare changes](https://github.com/AntelopeJS/dms-antelope-cloud/compare/v0.1.1...v0.1.2)

### 🩹 Fixes

- **setup:** Fill a managed project's empty Production and say ready only when Cloud holds it ([#96](https://github.com/AntelopeJS/dms-antelope-cloud/pull/96))
- **setup:** A volume Cloud refuses stops Production until an apply gives it one ([#99](https://github.com/AntelopeJS/dms-antelope-cloud/pull/99))
- **setup:** Give Production's app a sealed DMS_SETUP_TOKEN so the console's admin link carries it ([#100](https://github.com/AntelopeJS/dms-antelope-cloud/pull/100))
- **deps:** Peer @antelopejs/core ~1.25.0 and declare mocha ([#101](https://github.com/AntelopeJS/dms-antelope-cloud/pull/101))

### 🏡 Chore

- **deps:** Update mongo docker tag to v8.3 ([#91](https://github.com/AntelopeJS/dms-antelope-cloud/pull/91))
- **deps:** Update dependency @types/node to ^24.19.4 ([#97](https://github.com/AntelopeJS/dms-antelope-cloud/pull/97))
- **deps:** Update non-major dependencies ([#98](https://github.com/AntelopeJS/dms-antelope-cloud/pull/98))
- **deps:** Update dependency @antelopejs/nodemailer to ^0.0.16 ([#90](https://github.com/AntelopeJS/dms-antelope-cloud/pull/90))

### ❤️ Contributors

- Antony Rizzitelli

## v0.1.1

[compare changes](https://github.com/AntelopeJS/dms-antelope-cloud/compare/v0.1.0...v0.1.1)

### 🩹 Fixes

- **connection:** Name the environment's token when AntelopeJS Cloud refuses a managed one ([#92](https://github.com/AntelopeJS/dms-antelope-cloud/pull/92))

### 📖 Documentation

- **readme:** Select the 0.1.0 package version in the install example ([#94](https://github.com/AntelopeJS/dms-antelope-cloud/pull/94))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/tooling-configs to v0.10.16 ([#79](https://github.com/AntelopeJS/dms-antelope-cloud/pull/79))

### ❤️ Contributors

- Antony Rizzitelli
- dada-sudo

## v0.1.0

### 🚀 Enhancements

- Scaffold the Antelope Cloud DMS module and its test harness ([#1](https://github.com/AntelopeJS/dms-antelope-cloud/pull/1))
- **connection:** Connect the DMS to Antelope Cloud through the device flow ([#2](https://github.com/AntelopeJS/dms-antelope-cloud/pull/2))
- Publish the project's unpublished changes as versions through git ([#3](https://github.com/AntelopeJS/dms-antelope-cloud/pull/3))
- **resources:** Show what Antelope Cloud runs for each environment and its plan ([#5](https://github.com/AntelopeJS/dms-antelope-cloud/pull/5))
- **variables:** List and edit each environment's variables and secrets ([#6](https://github.com/AntelopeJS/dms-antelope-cloud/pull/6))
- **deployments:** List, follow and roll back deployments, and stream app logs ([#8](https://github.com/AntelopeJS/dms-antelope-cloud/pull/8))
- **environments:** Manage environments, promote versions and set up a project ([#4](https://github.com/AntelopeJS/dms-antelope-cloud/pull/4))
- **publish:** Show the resource note, follow the AntelopeJS Cloud steps live, and add the What's live widget ([#11](https://github.com/AntelopeJS/dms-antelope-cloud/pull/11))
- **setup:** Keep saying how to make the repository visible after a refused apply ([#16](https://github.com/AntelopeJS/dms-antelope-cloud/pull/16))
- **setup:** Give the app of a new project its port and its address ([#22](https://github.com/AntelopeJS/dms-antelope-cloud/pull/22))
- **resources:** Connect the app to the databases its environment runs ([#23](https://github.com/AntelopeJS/dms-antelope-cloud/pull/23))
- **module:** Stay out of an instance that sets no secretKey ([#25](https://github.com/AntelopeJS/dms-antelope-cloud/pull/25))
- **deployments:** Show the log of a failed build ([#27](https://github.com/AntelopeJS/dms-antelope-cloud/pull/27))
- **dashboard:** Put the dashboard online as a second service of the repository ([#28](https://github.com/AntelopeJS/dms-antelope-cloud/pull/28))
- **variables:** Set the values AntelopeJS Cloud can decide, per service ([#29](https://github.com/AntelopeJS/dms-antelope-cloud/pull/29))
- Promote next to main ([#40](https://github.com/AntelopeJS/dms-antelope-cloud/pull/40))
- **connection:** Connect a Cloud development environment through the managed option ([#86](https://github.com/AntelopeJS/dms-antelope-cloud/pull/86))

### 🔥 Performance

- **ci:** Run the backend tests as two shards balanced by recorded time (Wbbb30833-25) ([#75](https://github.com/AntelopeJS/dms-antelope-cloud/pull/75))
- **ci:** Run the e2e journeys as two Playwright shards (Wbbb30833-25) ([#81](https://github.com/AntelopeJS/dms-antelope-cloud/pull/81))
- **ci:** Run the backend tests as three shards (Wbbb30833-25) ([#82](https://github.com/AntelopeJS/dms-antelope-cloud/pull/82))

### 🩹 Fixes

- **deps:** Run on dms 0.19 and interface-dms 0.13 ([#7](https://github.com/AntelopeJS/dms-antelope-cloud/pull/7))
- Show the product as AntelopeJS Cloud ([#9](https://github.com/AntelopeJS/dms-antelope-cloud/pull/9))
- **deployments:** Wait for Deployments and Logs to load in e2e, and open one log stream per page load ([#12](https://github.com/AntelopeJS/dms-antelope-cloud/pull/12))
- Open only http and https addresses from AntelopeJS Cloud, and bound the busy wait ([#13](https://github.com/AntelopeJS/dms-antelope-cloud/pull/13))
- **deps:** Share interface-database-decorators 0.3, which dms 0.19.2 requires ([#15](https://github.com/AntelopeJS/dms-antelope-cloud/pull/15))
- **setup:** Create the planned project under one stored Idempotency-Key ([#18](https://github.com/AntelopeJS/dms-antelope-cloud/pull/18))
- **deployments:** Roll back an environment that also runs a database ([#19](https://github.com/AntelopeJS/dms-antelope-cloud/pull/19))
- **publish:** Offer the environments of the project, not only the repository's branches ([#20](https://github.com/AntelopeJS/dms-antelope-cloud/pull/20))
- **deployments:** Say why AntelopeJS Cloud did not deploy a built image ([#21](https://github.com/AntelopeJS/dms-antelope-cloud/pull/21))
- **deployments:** Word the rollback of one service in the singular ([#24](https://github.com/AntelopeJS/dms-antelope-cloud/pull/24))
- **store:** Run each query with run(), so the stores work on interface-database 0.4 ([#30](https://github.com/AntelopeJS/dms-antelope-cloud/pull/30))
- **deps:** Run on dms 0.20 and interface-dms 0.14, the released line ([#31](https://github.com/AntelopeJS/dms-antelope-cloud/pull/31))
- **deps:** Take zod ^3.25.0, the range interface-dms 0.14.2 requires ([#33](https://github.com/AntelopeJS/dms-antelope-cloud/pull/33))
- **deps:** Move to the batch drivers and the 15 November releases ([#34](https://github.com/AntelopeJS/dms-antelope-cloud/pull/34))
- **deps:** Take @antelopejs/tooling-configs 0.7.4, whose sync runs on Windows ([#35](https://github.com/AntelopeJS/dms-antelope-cloud/pull/35))
- **deps:** Move to the interface-dms 0.17 and dms 0.24 line ([#63](https://github.com/AntelopeJS/dms-antelope-cloud/pull/63))
- **deps:** Require interface-dms 0.17.2 and commit the dms 0.24.3 lock ([#74](https://github.com/AntelopeJS/dms-antelope-cloud/pull/74))
- **setup:** Give the starter what it needs to start in production ([#87](https://github.com/AntelopeJS/dms-antelope-cloud/pull/87))
- **release:** Leave the generated changelog out of the product-name check ([#89](https://github.com/AntelopeJS/dms-antelope-cloud/pull/89))
- **deps:** Depend on the stable @antelopejs/cloud-sdk

### 📦 Build

- Move to @antelopejs/tooling-configs 0.8 and the three-tier CI ([#36](https://github.com/AntelopeJS/dms-antelope-cloud/pull/36))
- **deps:** Update tooling-configs to 0.10.11 and gate ci on the hand-written jobs ([#78](https://github.com/AntelopeJS/dms-antelope-cloud/pull/78))
- **deps:** Update the AntelopeJS module locks ([#83](https://github.com/AntelopeJS/dms-antelope-cloud/pull/83))
- **deps:** Move to @antelopejs/dms 0.25.0 and tooling-configs 0.10.13 ([#84](https://github.com/AntelopeJS/dms-antelope-cloud/pull/84))
- **deps:** Move to @antelopejs/tooling-configs 0.10.15 (Wbbb30833-261) ([#85](https://github.com/AntelopeJS/dms-antelope-cloud/pull/85))

### 🏡 Chore

- **deps:** Bump tooling-configs to 0.5.2 ([#10](https://github.com/AntelopeJS/dms-antelope-cloud/pull/10))
- **deps:** Update dependency rimraf to v6.1.4 ([#55](https://github.com/AntelopeJS/dms-antelope-cloud/pull/55))
- **deps:** Update axllent/mailpit docker tag to v1.34 ([#60](https://github.com/AntelopeJS/dms-antelope-cloud/pull/60))
- **deps:** Update dependency vue to v3.5.46 ([#56](https://github.com/AntelopeJS/dms-antelope-cloud/pull/56))
- **deps:** Update dependency knip to v6.48.0 ([#65](https://github.com/AntelopeJS/dms-antelope-cloud/pull/65))
- **deps:** Update dependency @vitejs/plugin-vue to v6.0.11 ([#53](https://github.com/AntelopeJS/dms-antelope-cloud/pull/53))
- **deps:** Update dependency oxlint-tsgolint to v7.0.2008 ([#54](https://github.com/AntelopeJS/dms-antelope-cloud/pull/54))
- **deps:** Update dependency @vue/test-utils to v2.6.0 ([#62](https://github.com/AntelopeJS/dms-antelope-cloud/pull/62))
- **deps:** Update dependency @antelopejs/nodemailer to ^0.0.15 ([#52](https://github.com/AntelopeJS/dms-antelope-cloud/pull/52))
- **deps:** Land the stuck bot updates and tooling-configs 0.10.7 ([#68](https://github.com/AntelopeJS/dms-antelope-cloud/pull/68))
- **deps:** Update dependency prettier to v3.10.1 ([#69](https://github.com/AntelopeJS/dms-antelope-cloud/pull/69))
- **deps:** Update antelopejs tooling configs ([#59](https://github.com/AntelopeJS/dms-antelope-cloud/pull/59))
- **deps:** Update dependency mongodb-memory-server-core to v11.4.0 ([#67](https://github.com/AntelopeJS/dms-antelope-cloud/pull/67))
- **deps:** Update dependency mongodb to v7.9.1 ([#66](https://github.com/AntelopeJS/dms-antelope-cloud/pull/66))
- **deps:** Update dependency eslint-plugin-vue to v10.12.1 ([#64](https://github.com/AntelopeJS/dms-antelope-cloud/pull/64))
- **deps:** Update prettier-plugin-tailwindcss to ^0.8.0 (ANT-3686) ([#72](https://github.com/AntelopeJS/dms-antelope-cloud/pull/72))
- **deps:** Bump dms to 0.24.3 and dms-frontend to 0.11.12 (Wbbb30833-15) ([#73](https://github.com/AntelopeJS/dms-antelope-cloud/pull/73))
- **deps:** Update dependency @antelopejs/core to v1.24.9 ([#76](https://github.com/AntelopeJS/dms-antelope-cloud/pull/76))
- **deps:** Update non-major dependencies ([#80](https://github.com/AntelopeJS/dms-antelope-cloud/pull/80))
- Set up the public repository (SECURITY.md, package metadata, README header) ([#88](https://github.com/AntelopeJS/dms-antelope-cloud/pull/88))

### ✅ Tests

- **verify:** Drive the e2e suite from a repo-owned verify skill, and add the rollback and publish journeys ([#37](https://github.com/AntelopeJS/dms-antelope-cloud/pull/37))
- **e2e:** Keep the suite's config in e2e/, drop the verify skill, take tooling-configs 0.8.9 ([#42](https://github.com/AntelopeJS/dms-antelope-cloud/pull/42))

### 🤖 CI

- **e2e:** Install Chromium alone when its system packages cannot be fetched ([#14](https://github.com/AntelopeJS/dms-antelope-cloud/pull/14))
- Run the check jobs on Windows ([#32](https://github.com/AntelopeJS/dms-antelope-cloud/pull/32))
- Add the next-sync caller workflow ([#38](https://github.com/AntelopeJS/dms-antelope-cloud/pull/38))
- **e2e:** Export and cache both the dms-control and dms-e2e names ([#43](https://github.com/AntelopeJS/dms-antelope-cloud/pull/43))
- Run on our runners when RUNNER_CI names them, GitHub's otherwise ([#44](https://github.com/AntelopeJS/dms-antelope-cloud/pull/44))
- Move to journeys.config.ts and drop the dms-control names ([#45](https://github.com/AntelopeJS/dms-antelope-cloud/pull/45))
- Re-sync the AntelopeJS pack for the release app ([#47](https://github.com/AntelopeJS/dms-antelope-cloud/pull/47))
- Adopt the shared module lock refresh and checks ([#48](https://github.com/AntelopeJS/dms-antelope-cloud/pull/48))
- Stop forwarding the retired RELEASE_GITHUB_TOKEN ([#49](https://github.com/AntelopeJS/dms-antelope-cloud/pull/49))
- End the ubuntu and e2e-report gates cancelled in a cancelled run ([#71](https://github.com/AntelopeJS/dms-antelope-cloud/pull/71))

#### ⚠️ Breaking Changes

- **deps:** Run on dms 0.20 and interface-dms 0.14, the released line ([#31](https://github.com/AntelopeJS/dms-antelope-cloud/pull/31))
- Promote next to main ([#40](https://github.com/AntelopeJS/dms-antelope-cloud/pull/40))

### ❤️ Contributors

- Antony Rizzitelli
- dada-sudo

