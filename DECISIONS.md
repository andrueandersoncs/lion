<!-- Written by `bun run history write` from the project record in history/. Change the record, not this file. -->

# Decisions

Why Lion is the way it is. Every decision is a question that Lion's commits and its decision records answered; a record adds the context, the alternatives, and what the decision asserts, and each assertion is checked against Lion as it is now. 314 questions have been decided, 162 records explain them, and of what the records assert, 827 hold when Lion is run, 0 are broken, 485 are stated but not checked by running Lion, and 37 were replaced by a later word. A decision is written as claims in `history/notes/`, and this page is written from them.

| Decided | Question | Now | Record |
| --- | --- | --- | --- |
| 2025-12-03 | [`program-representation`](#program-representation) | `json-value` | [A Lion program is a JSON value, evaluated as it is, with no parser of its own](#json-programs) |
| 2025-12-11 | [`evaluation-error-representation`](#evaluation-error-representation) | `tagged-errors` | [The evaluator is written with Effect, and evaluating a program gives an Effect](#evaluate-with-effect) |
| 2025-12-11 | [`evaluation-library`](#evaluation-library) | `effect` | [The evaluator is written with Effect, and evaluating a program gives an Effect](#evaluate-with-effect) |
| 2025-12-11 | [`evaluator-design`](#evaluator-design) | `compile-to-direct-style` | [Lion compiles an expression to a function that runs in direct style, and enters Effect only where a node needs it](#compiled-evaluation), [The evaluator is written with Effect, and evaluating a program gives an Effect](#evaluate-with-effect) |
| 2025-12-11 | [`host-entry-point`](#host-entry-point) | `run` | [The evaluator is written with Effect, and evaluating a program gives an Effect](#evaluate-with-effect) |
| 2025-12-19 | [`repl-surface`](#repl-surface) | `graph-editor` | [The REPL is a semantic graph editor over the program's JSON, and the source view and the `/stream` prototype are gone](#graph-editor-is-the-repl) |
| 2025-12-20 | [`library-function-arity`](#library-function-arity) | `strict` | [A call gives a function as many arguments as it takes, and any other number fails with one form of message](#arity-rule) |
| 2025-12-26 | [`evaluate-result-type`](#evaluate-result-type) | `unknown` |  |
| 2025-12-26 | [`test-runner`](#test-runner) | `vitest` |  |
| 2025-12-28 | [`evaluator-structure`](#evaluator-structure) | `unit-per-form` |  |
| 2025-12-29 | [`special-form-dispatch`](#special-form-dispatch) | `form-schemas` |  |
| 2025-12-31 | [`object-get-missing-key`](#object-get-missing-key) | `fails-unless-given-a-value` | [object/get fails on a key a record does not have, unless it is given the value to use instead](#object-get-tells-missing-keys), [Lion's values are JSON, so the standard library never gives `undefined`, `NaN`, or `Infinity`](#values-are-json) |
| 2026-01-01 | [`test-location`](#test-location) | `tests-folder` |  |
| 2026-03-20 | [`evaluation-runtime`](#evaluation-runtime) | `run-to-completion` | [Evaluation runs to its end in one pass, and does not pause at host calls to resume from a log](#no-resumable-evaluation) |
| 2026-03-20 | [`host-operation-effectfulness`](#host-operation-effectfulness) | `effectful-by-default` |  |
| 2026-03-20 | [`library-function-names`](#library-function-names) | `module-slash-name` | [Library functions are named `module/name`, with modules named for the kind of value they work on, such as `number/add`](#library-names-module-slash-name) |
| 2026-03-20 | [`library-module-organization`](#library-module-organization) | `value-kind-modules` | [Library functions are named `module/name`, with modules named for the kind of value they work on, such as `number/add`](#library-names-module-slash-name) |
| 2026-03-20 | [`lint-format-tool`](#lint-format-tool) | `ultracite` | [Every commit runs the tests and the formatter, and CI checks every pull request and push to `main`](#quality-gates) |
| 2026-03-20 | [`package-manager`](#package-manager) | `bun` |  |
| 2026-03-20 | [`quality-gates`](#quality-gates) | `pre-commit-hook-and-ci` | [Every commit runs the tests and the formatter, and CI checks every pull request and push to `main`](#quality-gates) |
| 2026-03-20 | [`test-command`](#test-command) | `bun-run-test` | [Every commit runs the tests and the formatter, and CI checks every pull request and push to `main`](#quality-gates) |
| 2026-03-26 | [`evaluation-pause-signal`](#evaluation-pause-signal) | `error` |  |
| 2026-03-26 | [`test-style`](#test-style) | `property-based` | [Lion's tests are property-based, checked against a model, a round trip, or an equivalence](#property-based-tests) |
| 2026-03-27 | [`effect-code-style`](#effect-code-style) | `pipe` |  |
| 2026-03-27 | [`core-package-visibility`](#core-package-visibility) | `public` |  |
| 2026-03-29 | [`agent-program-format`](#agent-program-format) | `json-file` | [The coding agent in `packages/agent` is a Lion program, `agent.json`, run by a small host file](#agent-as-lion-program) |
| 2026-03-29 | [`agent-shorthand-syntax`](#agent-shorthand-syntax) | `define-in-program` | [The coding agent in `packages/agent` is a Lion program, `agent.json`, run by a small host file](#agent-as-lion-program) |
| 2026-03-30 | [`bind-function-name`](#bind-function-name) | `func/bind` |  |
| 2026-03-30 | [`special-form-prefix`](#special-form-prefix) | `plain` | [Special forms keep plain names, such as `"define"`, with no prefix](#special-forms-plain-names), [Special forms are written with a leading slash, such as `"/define"`](#special-forms-slash-prefix) |
| 2026-03-31 | [`property-access-function`](#property-access-function) | `object/get` |  |
| 2026-03-31 | [`array-without-function-head`](#array-without-function-head) | `error` | [An array is always a special form or a call, never a list that evaluates to itself](#arrays-are-never-data) |
| 2026-04-01 | [`lambda-arity`](#lambda-arity) | `strict` | [A call gives a function as many arguments as it takes, and any other number fails with one form of message](#arity-rule), [A lambda takes as many arguments as it has parameters, and a callback gives a function as many as it takes](#lambda-takes-its-parameters) |
| 2026-04-02 | [`record-pattern-keys`](#record-pattern-keys) | `exact` | [A record pattern in `match` fits any record that has the pattern's keys with values that fit](#record-patterns-by-keys), [A record fits only a record with the same keys, and `schema/open` allows more](#records-are-exact), [Anything is a schema, one rule says what fits it, and a schema with logic variables in it is a pattern](#schemas-are-logic) |
| 2026-04-03 | [`library-helpers-location`](#library-helpers-location) | `modules-lib-folder` |  |
| 2026-04-04 | [`closure-environment-implementation`](#closure-environment-implementation) | `shared-mutable-frames` | [Environments form a chain from local to global, and a lambda closes over the environment it is made in](#lexical-closures) |
| 2026-04-04 | [`lambda-closure-environment`](#lambda-closure-environment) | `enclosing-environment` | [Environments form a chain from local to global, and a lambda closes over the environment it is made in](#lexical-closures) |
| 2026-04-06 | [`license`](#license) | `mit` |  |
| 2026-04-06 | [`site-domain`](#site-domain) | `lionlang-dev` |  |
| 2026-04-06 | [`site-examples`](#site-examples) | `list-operations` |  |
| 2026-04-06 | [`core-npm-access`](#core-npm-access) | `public` |  |
| 2026-04-06 | [`package-scope`](#package-scope) | `lionlang` |  |
| 2026-04-06 | [`docs-rebase-conflicts`](#docs-rebase-conflicts) | `resolved` |  |
| 2026-04-06 | [`core-homepage`](#core-homepage) | `lionlang-dev` |  |
| 2026-04-19 | [`core-entry-point`](#core-entry-point) | `subpath-exports` |  |
| 2026-04-19 | [`ui-stream-documents`](#ui-stream-documents) | `single-source` |  |
| 2026-04-19 | [`ui-stream-transport`](#ui-stream-transport) | `json-patch` |  |
| 2026-04-19 | [`ui-streaming-architecture`](#ui-streaming-architecture) | `source-as-state` |  |
| 2026-04-19 | [`unbound-string-semantics`](#unbound-string-semantics) | `settled-by-scope` | [A string means what the scopes it is written in declare, a define binds in its body, a binding can take a form's name, and a condition is true or false](#names-by-scope) |
| 2026-09-17 | [`bun-install-linker`](#bun-install-linker) | `hoisted` |  |
| 2026-09-17 | [`editor-source-pane`](#editor-source-pane) | `no-persistent-text-pane` | [The REPL is a semantic graph editor over the program's JSON, and the source view and the `/stream` prototype are gone](#graph-editor-is-the-repl) |
| 2026-09-17 | [`lint-generated-files`](#lint-generated-files) | `excluded` |  |
| 2026-09-17 | [`cli-effect-cli-module`](#cli-effect-cli-module) | `stable-effect-cli` | [Lion moves from Effect 3 to Effect 4](#effect-v4) |
| 2026-09-17 | [`effect-version`](#effect-version) | `effect-4` | [Lion moves from Effect 3 to Effect 4](#effect-v4) |
| 2026-09-17 | [`editor-graph-library`](#editor-graph-library) | `react-flow-elk` |  |
| 2026-09-17 | [`editor-json-parser`](#editor-json-parser) | `jsonc-parser-strict` |  |
| 2026-09-17 | [`editor-json-strictness`](#editor-json-strictness) | `strict-json` |  |
| 2026-09-17 | [`editor-text-component`](#editor-text-component) | `codemirror-6` |  |
| 2026-09-18 | [`jev-evaluation-trigger`](#jev-evaluation-trigger) | `explicit-run` |  |
| 2026-09-18 | [`graph-value-flow-direction`](#graph-value-flow-direction) | `left-to-right` |  |
| 2026-09-20 | [`editor-workspace-layout`](#editor-workspace-layout) | `full-width-graph` |  |
| 2026-09-21 | [`graph-branch-folding`](#graph-branch-folding) | `always-expanded` |  |
| 2026-09-21 | [`output-dock-collapsing`](#output-dock-collapsing) | `collapsible` |  |
| 2026-09-21 | [`completion-proof-storage`](#completion-proof-storage) | `outside-git` |  |
| 2026-09-21 | [`graph-edge-direction`](#graph-edge-direction) | `value-to-consumer` |  |
| 2026-09-21 | [`cli-packaging`](#cli-packaging) | `bundled-core-and-editor` | [`@lionlang/cli` carries its own copy of `@lionlang/core` and the built graph editor, so it is released with every core release](#cli-bundles-editor) |
| 2026-09-21 | [`cli-install-scope`](#cli-install-scope) | `project-or-global` |  |
| 2026-11-04 | [`site-button-effect`](#site-button-effect) | `still-buttons` |  |
| 2026-11-04 | [`docs-example-results`](#docs-example-results) | `run-real-core` | [Every example on lionlang.dev runs on the real `@lionlang/core`, and the docs build writes each example's real result](#live-examples-run-real-core) |
| 2026-11-04 | [`goal-directed-example-recursion`](#goal-directed-example-recursion) | `left-recursion` | [Every example on lionlang.dev runs on the real `@lionlang/core`, and the docs build writes each example's real result](#live-examples-run-real-core) |
| 2026-11-04 | [`site-asset-caching`](#site-asset-caching) | `hash-versioned-urls` | [Every example on lionlang.dev runs on the real `@lionlang/core`, and the docs build writes each example's real result](#live-examples-run-real-core) |
| 2026-11-04 | [`typecheck-scope`](#typecheck-scope) | `sources-only` |  |
| 2026-11-10 | [`logic-paradigm`](#logic-paradigm) | `datalog` | [Logic programming in Lion is Datalog, built into the Lisp as ordinary forms and values](#datalog-logic-layer) |
| 2026-11-10 | [`logic-syntax`](#logic-syntax) | `ordinary-forms-and-values` | [Logic programming in Lion is Datalog, built into the Lisp as ordinary forms and values](#datalog-logic-layer) |
| 2026-11-10 | [`question-mark-name-precedence`](#question-mark-name-precedence) | `binding-wins` | [Logic programming in Lion is Datalog, built into the Lisp as ordinary forms and values](#datalog-logic-layer) |
| 2026-11-10 | [`termination-check`](#termination-check) | `weak-acyclicity` | [A recursive rule cannot compute new values for its head, so evaluation always ends](#recursion-cannot-compute-values) |
| 2026-11-10 | [`aggregation-through-recursion`](#aggregation-through-recursion) | `lattice-aggregates-only` | [Recursion may aggregate only through lattice aggregates, whose values move one way](#lattice-recursion) |
| 2026-11-10 | [`query-evaluation`](#query-evaluation) | `goal-directed-magic-sets` | [A query with a known argument runs a magic-sets rewrite and gives the answers full evaluation gives](#goal-directed-magic-sets) |
| 2026-11-10 | [`rule-computed-values-in-rewrite`](#rule-computed-values-in-rewrite) | `never-drive` | [A query with a known argument runs a magic-sets rewrite and gives the answers full evaluation gives](#goal-directed-magic-sets) |
| 2026-11-10 | [`keyed-relation-fact-semantics`](#keyed-relation-fact-semantics) | `upsert` | [A keyed relation holds one row per key, and a fact whose key is present replaces the row](#keyed-relations-upsert) |
| 2026-11-10 | [`database-save-format`](#database-save-format) | `lion-program` | [A logic database is saved as a Lion program of forms that rebuild it](#snapshots-are-programs) |
| 2026-11-10 | [`site-worker-scheduler`](#site-worker-scheduler) | `prevent-scheduler-yield` |  |
| 2026-11-11 | [`database-change-atomicity`](#database-change-atomicity) | `all-or-nothing` | [A change to the logic database is all or nothing, keeps every invariant, and adds nothing the database already holds](#all-or-nothing-changes) |
| 2026-11-11 | [`database-change-unit`](#database-change-unit) | `form` | [A change to the logic database is all or nothing, keeps every invariant, and adds nothing the database already holds](#all-or-nothing-changes) |
| 2026-11-11 | [`feature-design-principle`](#feature-design-principle) | `least-astonishment` | [Lion's features and semantics are designed by the principle of least astonishment](#least-astonishment) |
| 2026-11-11 | [`invariant-syntax`](#invariant-syntax) | `query-assert-option` | [A change to the logic database is all or nothing, keeps every invariant, and adds nothing the database already holds](#all-or-nothing-changes), [Lion's features and semantics are designed by the principle of least astonishment](#least-astonishment) |
| 2026-11-11 | [`javascript-json-disagreement`](#javascript-json-disagreement) | `follow-json` | [Lion's values are JSON, so the standard library never gives `undefined`, `NaN`, or `Infinity`](#values-are-json) |
| 2026-11-11 | [`non-finite-arithmetic`](#non-finite-arithmetic) | `arithmetic-error` | [Lion's values are JSON, so the standard library never gives `undefined`, `NaN`, or `Infinity`](#values-are-json) |
| 2026-11-11 | [`string-argument-order`](#string-argument-order) | `text-first` |  |
| 2026-11-11 | [`docs-organization`](#docs-organization) | `diataxis` |  |
| 2026-11-12 | [`aggregate-representation`](#aggregate-representation) | `waiting-call` |  |
| 2026-11-12 | [`and-or-evaluation`](#and-or-evaluation) | `short-circuit` | [Where the behavior of a base form is unclear, Lion does what Scheme does](#scheme-where-unclear) |
| 2026-11-12 | [`combining-function-arity`](#combining-function-arity) | `zero-or-more` | [Combining nothing gives what Scheme gives: and and or of no goals, and sums, products, and joins of no arguments](#scheme-identities-and-zip), [Where the behavior of a base form is unclear, Lion does what Scheme does](#scheme-where-unclear) |
| 2026-11-12 | [`filter-truthiness`](#filter-truthiness) | `strict-boolean` |  |
| 2026-11-12 | [`logic-form-classes`](#logic-form-classes) | `one-logic-form-class` |  |
| 2026-11-12 | [`special-form-table`](#special-form-table) | `entry-calls-evaluator` |  |
| 2026-11-12 | [`unclear-base-form-behavior`](#unclear-base-form-behavior) | `follow-scheme-racket` | [Where the behavior of a base form is unclear, Lion does what Scheme does](#scheme-where-unclear) |
| 2026-11-12 | [`which-functions-wait`](#which-functions-wait) | `every-function` | [Whatever needs a logic variable's value waits until the variable is bound](#waiting-rule) |
| 2026-11-12 | [`engine-derivation`](#engine-derivation) | `on-demand-per-relation` |  |
| 2026-11-12 | [`goal-as-value`](#goal-as-value) | `asked` | [Whatever needs the value of a goal asks it](#asking-rule) |
| 2026-11-12 | [`benchmark-process-isolation`](#benchmark-process-isolation) | `process-per-version` | [Measure every change to core for its code, its semantics, its speed, and how well its tests catch broken code](#measure-every-change) |
| 2026-11-12 | [`core-change-measurement`](#core-change-measurement) | `every-change` | [Measure every change to core for its code, its semantics, its speed, and how well its tests catch broken code](#measure-every-change) |
| 2026-11-12 | [`misspelled-module-names`](#misspelled-module-names) | `error` | [An unbound `module/name` string that reads as a misspelled name is an `UnboundNameError`, and any other unbound string stays a string](#misspelled-names-are-errors) |
| 2026-11-12 | [`relation-call-arguments`](#relation-call-arguments) | `schemas` | [Anything is a schema, one rule says what fits it, and a schema with logic variables in it is a pattern](#schemas-are-logic) |
| 2026-11-12 | [`schema-checking`](#schema-checking) | `one-fitting-rule` | [Anything is a schema, one rule says what fits it, and a schema with logic variables in it is a pattern](#schemas-are-logic) |
| 2026-11-12 | [`unbound-name-error-string-field`](#unbound-name-error-string-field) | `unbound` | [An unbound `module/name` string that reads as a misspelled name is an `UnboundNameError`, and any other unbound string stays a string](#misspelled-names-are-errors) |
| 2026-11-12 | [`measure-speed`](#measure-speed) | `skip` |  |
| 2026-11-12 | [`docs-example-coverage`](#docs-example-coverage) | `build-checked` | [Every feature is used in a docs example with output that was run, and the docs build fails when a special form or library function is in no example](#every-feature-in-docs) |
| 2026-11-13 | [`toc-section-reached`](#toc-section-reached) | `where-link-puts-heading` |  |
| 2026-11-13 | [`arity-checks`](#arity-checks) | `one-takes-function` | [A call gives a function as many arguments as it takes, and any other number fails with one form of message](#arity-rule) |
| 2026-11-13 | [`measure-unchanged-core`](#measure-unchanged-core) | `skip` |  |
| 2026-11-13 | [`research-corroboration-basis`](#research-corroboration-basis) | `first-hand-publishers` | [The research skill counts the publishers who give an answer first-hand, not the sources that state it](#research-counts-publishers) |
| 2026-11-13 | [`record-key-check`](#record-key-check) | `any-json-key-but-proto` |  |
| 2026-11-13 | [`text-built-on-lion`](#text-built-on-lion) | `lion-expressions` | [Text built on Lion is computed by Lion expressions, not filled into a template, and a helper any program would want goes into the standard library](#lion-computes-page-text) |
| 2026-11-13 | [`reasoning-belief-judging`](#reasoning-belief-judging) | `from-formed-version` | [A belief is judged by the evidence of every version from the one it was formed in on, and an explanation by the versions where its problem shows](#beliefs-judged-from-their-version) |
| 2026-11-13 | [`skill-lion-runtime`](#skill-lion-runtime) | `published-cli` | [The skills' scripts run the published `@lionlang/cli`, never the copy of Lion in the project](#skills-use-published-cli) |
| 2026-11-13 | [`reasoning-ambiguous-question`](#reasoning-ambiguous-question) | `ask-user` | [A question only the user may settle is asked, not answered by the agent, and an answer from anyone else is listed as presumed](#user-decides-ambiguity) |
| 2026-11-13 | [`research-figure-recording`](#research-figure-recording) | `as-written` | [The agent copies a figure as its source writes it and the model computes the rest, so every number in a claim must be written in its quote](#engine-computes-model-interprets) |
| 2026-11-13 | [`why-premises`](#why-premises) | `every-goal` | [`why` shows every goal of a rule's body as it held, `=` and `in` among them](#why-shows-every-goal) |
| 2026-11-13 | [`chase-strategy`](#chase-strategy) | `restricted-datalog-first-parallel` |  |
| 2026-11-13 | [`termination-check-scope`](#termination-check-scope) | `recursive-rules-only` |  |
| 2026-11-14 | [`dependency-graph-recompute`](#dependency-graph-recompute) | `only-with-equality-rule` |  |
| 2026-11-14 | [`equality-generating-dependencies`](#equality-generating-dependencies) | `equality-rule-head` |  |
| 2026-11-14 | [`equality-rule-placement`](#equality-rule-placement) | `group-that-invents-what-it-meets` |  |
| 2026-11-14 | [`goal-directed-sharing`](#goal-directed-sharing) | `share-full-relations` | [Goal-directed queries share what is derived in full, and a relation is derived when a goal first reads it](#goal-directed-shares-full-relations) |
| 2026-11-14 | [`magic-guard-placement`](#magic-guard-placement) | `lead-when-lookup` | [Goal-directed queries share what is derived in full, and a relation is derived when a goal first reads it](#goal-directed-shares-full-relations) |
| 2026-11-14 | [`change-release-placement`](#change-release-placement) | `ancestry` | [Keep the changelog and the decisions as a Lion model of the git history](#project-record-in-lion) |
| 2026-11-14 | [`development-model`](#development-model) | `one-record-of-claims` | [Lion's development is one record of claims, and what a decision asserts is checked against Lion](#one-record-of-claims), [Keep a research model of Lion's development that checks the project against itself](#research-model-of-development) |
| 2026-11-14 | [`project-record-form`](#project-record-form) | `lion-model-of-git-history` |  |
| 2026-11-14 | [`project-record-format`](#project-record-format) | `lion-model-of-git` | [Keep the changelog and the decisions as a Lion model of the git history](#project-record-in-lion) |
| 2026-11-14 | [`research-model-storage`](#research-model-storage) | `rebuilt-from-sources` | [Keep a research model of Lion's development that checks the project against itself](#research-model-of-development) |
| 2026-11-14 | [`research-open-findings`](#research-open-findings) | `known-findings-list` | [Keep a research model of Lion's development that checks the project against itself](#research-model-of-development) |
| 2026-11-15 | [`direction-stopping`](#direction-stopping) | `patience-since-last-payoff` | [A direction or a lead is set aside after as many misses in a row as its patience, counted since its last payoff](#patience-since-last-payoff) |
| 2026-11-15 | [`next-experiment-choice`](#next-experiment-choice) | `agent-decides` | [A direction or a lead is set aside after as many misses in a row as its patience, counted since its last payoff](#patience-since-last-payoff) |
| 2026-11-15 | [`research-lead-done`](#research-lead-done) | `corroborated` | [A research lead is done when every question it pursues has an answer two publishers give first-hand](#lead-done-when-confirmed) |
| 2026-11-15 | [`score-direction`](#score-direction) | `rule-per-direction` | [A version improves a score when its worst run beats the best that any earlier version was sure to give](#score-improves-past-noise) |
| 2026-11-15 | [`score-improvement`](#score-improvement) | `worst-run-beats-best-sure` | [A version improves a score when its worst run beats the best that any earlier version was sure to give](#score-improves-past-noise) |
| 2026-11-15 | [`score-requirements`](#score-requirements) | `requires-list` | [A version's runs of a score count only where what the score requires holds](#score-requirements) |
| 2026-11-16 | [`development-page`](#development-page) | `changelog-timeline` | [Lion's development is one record of claims, and what a decision asserts is checked against Lion](#one-record-of-claims) |
| 2026-11-16 | [`failed-feature-probe`](#failed-feature-probe) | `reported` | [A probe can read the repository, run a declared command, and answer for a feature](#probes-observe-the-repository) |
| 2026-11-16 | [`probe-questions`](#probe-questions) | `behaviors-and-features` | [A probe can read the repository, run a declared command, and answer for a feature](#probes-observe-the-repository) |
| 2026-11-16 | [`probe-reach`](#probe-reach) | `lion-and-repository` | [A probe can read the repository, run a declared command, and answer for a feature](#probes-observe-the-repository) |
| 2026-11-16 | [`answers-of-a-rule-body`](#answers-of-a-rule-body) | `batches` | [What a database derived follows a change to its facts](#derived-rows-follow-changes) |
| 2026-11-16 | [`assertion-example-answer`](#assertion-example-answer) | `first-in-sort-order` | [What a database derived follows a change to its facts](#derived-rows-follow-changes) |
| 2026-11-16 | [`derived-rows-on-fact-change`](#derived-rows-on-fact-change) | `follow-the-change` | [What a database derived follows a change to its facts](#derived-rows-follow-changes) |
| 2026-11-16 | [`undoing-a-change-to-facts`](#undoing-a-change-to-facts) | `take-back-each-row` | [What a database derived follows a change to its facts](#derived-rows-follow-changes) |
| 2026-11-17 | [`derived-rows-on-refused-change`](#derived-rows-on-refused-change) | `follow-back` | [Every change is followed, and a relation that cannot be followed is derived again on its own](#every-change-is-followed) |
| 2026-11-17 | [`derived-rows-on-rule-change`](#derived-rows-on-rule-change) | `derive-again-what-changed` | [Every change is followed, and a relation that cannot be followed is derived again on its own](#every-change-is-followed) |
| 2026-11-17 | [`rule-that-invents-on-change`](#rule-that-invents-on-change) | `weighted-rows` | [Every change is followed, and a relation that cannot be followed is derived again on its own](#every-change-is-followed), [A group whose rules invent or make values one follows a change a component of values at a time](#follow-a-component-at-a-time), [Rows carry weights and the time they hold, and every change is a change to candidates](#rows-carry-weights) |
| 2026-11-17 | [`unfollowable-relation-on-change`](#unfollowable-relation-on-change) | `derive-again-and-compare-once-read` | [Every change is followed, and a relation that cannot be followed is derived again on its own](#every-change-is-followed) |
| 2026-11-17 | [`where-mutations-run`](#where-mutations-run) | `copies-of-the-working-tree` | [Every change is followed, and a relation that cannot be followed is derived again on its own](#every-change-is-followed) |
| 2026-11-17 | [`agent-instructions-layout`](#agent-instructions-layout) | `index-with-guidelines` | [AGENTS.md is a short index, and what each practice needs beyond its main rule is a guideline in `guidelines/`](#guidelines-folder) |
| 2026-11-17 | [`package-readme-source`](#package-readme-source) | `written-from-readme` | [The README of `@lionlang/core` is written from the repository's README](#package-readme) |
| 2026-11-17 | [`ci-test-concurrency`](#ci-test-concurrency) | `one-package-at-a-time` | [CI runs one package's tests at a time, and a test has two minutes in every package](#ci-test-concurrency) |
| 2026-11-17 | [`why-fact-not-holding`](#why-fact-not-holding) | `absent-tree` | [`why` tells why a fact does not hold, and marks what is only assumed](#why-tells-absence) |
| 2026-11-17 | [`why-derivation-shown`](#why-derivation-shown) | `found-first-by-new-derivation` | [`why` tells the derivation a new database finds first](#why-tells-first-derivation) |
| 2026-11-17 | [`reasoning-direction-record-across-scores`](#reasoning-direction-record-across-scores) | `carried-list` | [A direction's record says nothing about a score none of its experiments ran with an earlier version to beat](#direction-record-speaks-for-its-scores) |
| 2026-11-17 | [`reasoning-experiment-expectation-judging`](#reasoning-experiment-expectation-judging) | `its-own-version` | [What an experiment was expected to do is a belief that tries its direction, judged in the version it was formed in and no other](#experiment-expectation-in-its-version) |
| 2026-11-18 | [`merge-survivor`](#merge-survivor) | `least-member-fewest-nested-then-first-sorted` | [Values a key or an equality rule makes one are written as their least member](#least-member-survives-a-merge) |
| 2026-11-18 | [`research-layout`](#research-layout) | `one-shared-model` | [Research runs add to one shared Lion model in `research/`, committed with its sources and the programs that prove its conclusions](#research-compounds) |
| 2026-11-18 | [`compiled-code-lifetime`](#compiled-code-lifetime) | `kept-by-lambda` | [Lion compiles an expression to a function that runs in direct style, and enters Effect only where a node needs it](#compiled-evaluation) |
| 2026-11-18 | [`deep-calls`](#deep-calls) | `unwind-to-run-loop` | [Lion compiles an expression to a function that runs in direct style, and enters Effect only where a node needs it](#compiled-evaluation) |
| 2026-11-18 | [`scope-bindings-store`](#scope-bindings-store) | `map` | [Lion compiles an expression to a function that runs in direct style, and enters Effect only where a node needs it](#compiled-evaluation) |
| 2026-11-18 | [`rest-of-a-record`](#rest-of-a-record) | `schema-open-second-argument` | [What a record or list of schemas leaves over is its rest, and `schema/open` takes a schema for it](#rest-of-a-record) |
| 2026-11-18 | [`library-argument-checks`](#library-argument-checks) | `guard-then-decoder` | [A library function passes arguments of the right kinds through a guard compiled from its schemas, and runs the decoder only on the others](#library-argument-guards) |
| 2026-11-18 | [`merging-what-a-key-gets`](#merging-what-a-key-gets) | `any-aggregate-merge` | [A keyed relation can merge what a key gets: each merged column joins its candidates with a lattice aggregate, and facts are candidates too](#merging-what-a-key-gets), [A relation is a key and how its candidates combine: rules that aggregate merge as a declared merge does, a merge takes any aggregate, and retract takes rules and invariants back](#one-relation-model) |
| 2026-11-18 | [`skill-eval-agent-folder`](#skill-eval-agent-folder) | `outside-repository` | [A skill eval's agent works outside the repository, and never sees a transcript](#skill-eval-outside-repository) |
| 2026-11-18 | [`asking-what-would-hold`](#asking-what-would-hold) | `assuming-question` | [`assuming` asks a question of the database as it would be after some changes](#asking-what-would-hold) |
| 2026-11-18 | [`schema-asks-about-another-value`](#schema-asks-about-another-value) | `only-smaller-values` | [A schema that asks about itself gets its least consistent answer, and asks again only about smaller values](#schema-asks-about-itself) |
| 2026-11-18 | [`schema-asks-about-itself`](#schema-asks-about-itself) | `least-consistent-answer-else-no-answer` | [A schema that asks about itself gets its least consistent answer, and asks again only about smaller values](#schema-asks-about-itself) |
| 2026-11-18 | [`assuming-and-invariants`](#assuming-and-invariants) | `invariants-keep-the-database` | [An invariant does not refuse a change that `assuming` only assumes](#assuming-and-invariants) |
| 2026-11-19 | [`following-a-change-to-facts`](#following-a-change-to-facts) | `candidates-by-level` | [Rows carry weights and the time they hold, and every change is a change to candidates](#rows-carry-weights) |
| 2026-11-19 | [`order-a-rule-head-sum-adds-in`](#order-a-rule-head-sum-adds-in) | `sort-order` | [Rows carry weights and the time they hold, and every change is a change to candidates](#rows-carry-weights) |
| 2026-11-19 | [`two-rows-with-one-key-inside-a-group`](#two-rows-with-one-key-inside-a-group) | `read-from-the-level-after` | [A row beside one with its key is read a level later, `why` finds its answer when asked, and a group keeps only what its rules need](#rows-read-when-held) |
| 2026-11-19 | [`what-a-group-keeps-of-its-rows`](#what-a-group-keeps-of-its-rows) | `what-its-rules-need` | [A row beside one with its key is read a level later, `why` finds its answer when asked, and a group keeps only what its rules need](#rows-read-when-held) |
| 2026-11-19 | [`where-why-finds-a-derivation`](#where-why-finds-a-derivation) | `found-when-asked` | [A row beside one with its key is read a level later, `why` finds its answer when asked, and a group keeps only what its rules need](#rows-read-when-held) |
| 2026-11-19 | [`completion-proof-scope`](#completion-proof-scope) | `visible-changes` | [The record's pages hold no trace of the commit they are in, a reworded sentence of the docs leaves the record instead of failing it, and only a change people see is proved by a recording](#process-costs-what-it-earns) |
| 2026-11-19 | [`engine-mechanics-docs`](#engine-mechanics-docs) | `engine-md` | [The record's pages hold no trace of the commit they are in, a reworded sentence of the docs leaves the record instead of failing it, and only a change people see is proved by a recording](#process-costs-what-it-earns) |
| 2026-11-19 | [`record-pages-and-their-commit`](#record-pages-and-their-commit) | `pages-from-the-record-alone` | [The record's pages hold no trace of the commit they are in, a reworded sentence of the docs leaves the record instead of failing it, and only a change people see is proved by a recording](#process-costs-what-it-earns) |
| 2026-11-19 | [`reworded-doc-sentence`](#reworded-doc-sentence) | `claim-left-out` | [The record's pages hold no trace of the commit they are in, a reworded sentence of the docs leaves the record instead of failing it, and only a change people see is proved by a recording](#process-costs-what-it-earns) |
| 2026-11-19 | [`condition-truth`](#condition-truth) | `true-or-false` | [A string means what the scopes it is written in declare, a define binds in its body, a binding can take a form's name, and a condition is true or false](#names-by-scope), [Ten of the differences from Scheme that R7RS-small's cases show are departures, each for a reason Lion already has](#r7rs-departures-decided) |
| 2026-11-19 | [`define-scope`](#define-scope) | `body` | [A string means what the scopes it is written in declare, a define binds in its body, a binding can take a form's name, and a condition is true or false](#names-by-scope) |
| 2026-11-19 | [`form-name-bindings`](#form-name-bindings) | `shadow-in-scope` | [A string means what the scopes it is written in declare, a define binds in its body, a binding can take a form's name, and a condition is true or false](#names-by-scope) |
| 2026-11-19 | [`aggregated-relation-candidates`](#aggregated-relation-candidates) | `merge-from-rules` | [A relation is a key and how its candidates combine: rules that aggregate merge as a declared merge does, a merge takes any aggregate, and retract takes rules and invariants back](#one-relation-model) |
| 2026-11-19 | [`rule-retraction`](#rule-retraction) | `retract-the-form` | [A relation is a key and how its candidates combine: rules that aggregate merge as a declared merge does, a merge takes any aggregate, and retract takes rules and invariants back](#one-relation-model) |
| 2026-11-19 | [`assuming-changes`](#assuming-changes) | `fact-retract-rule` | [`assuming` adds rules and takes rules and invariants back, as the forms it holds do on their own](#assuming-rules) |
| 2026-11-19 | [`held-rule-variables`](#held-rule-variables) | `question-scope` | [`assuming` adds rules and takes rules and invariants back, as the forms it holds do on their own](#assuming-rules) |
| 2026-11-19 | [`analysis-strings`](#analysis-strings) | `read-by-scope` | [The analysis reads every string by the scopes the evaluator reads it by, and the graph editor shows what each one means](#analysis-reads-by-scope) |
| 2026-11-19 | [`call-head-name`](#call-head-name) | `name-looked-up-where-the-call-runs` | [Logic forms, forms that wait, and code that `eval` runs read strings by the scopes they are written in](#logic-forms-read-by-scope) |
| 2026-11-19 | [`eval-code-declarations`](#eval-code-declarations) | `declares-its-definitions` | [Logic forms, forms that wait, and code that `eval` runs read strings by the scopes they are written in](#logic-forms-read-by-scope) |
| 2026-11-19 | [`form-name-definition-in-own-body`](#form-name-definition-in-own-body) | `error-that-says-why` | [A body cannot define the name of a form it uses](#form-name-definition) |
| 2026-11-19 | [`logic-form-strings`](#logic-form-strings) | `written-scope` | [Logic forms, forms that wait, and code that `eval` runs read strings by the scopes they are written in](#logic-forms-read-by-scope) |
| 2026-11-19 | [`sum-rounding`](#sum-rounding) | `exact-sum` | [Every number is exact, so what the solver proves holds of plain code](#exact-numbers), [A sum is rounded once, so the order of its values never changes it](#exact-sums) |
| 2026-11-19 | [`research-page-engine`](#research-page-engine) | `lion-command-worker` | [A research page runs the Lion of the lion command that checks it](#research-page-runs-checking-lion) |
| 2026-11-19 | [`schema-binds-its-value`](#schema-binds-its-value) | `list-finite-schemas` | [A schema stands for each value it allows: schema/fits? binds the value it checks when its schema can list them](#schemas-list-their-values) |
| 2026-11-19 | [`solve-typed-variables`](#solve-typed-variables) | `exact-linear-decision-in-lion` | [A variable that a schema types and no goal binds is solved for: the filters about it become constraints, decided exactly in Lion](#solve-typed-variables) |
| 2026-11-19 | [`eventually-rules`](#eventually-rules) | `questions-over-run-states` | [Rules about what must eventually happen are questions about the states of every run, which the solver decides for amounts of any size](#eventually-rules) |
| 2026-11-19 | [`command-proofs`](#command-proofs) | `induction-as-a-question` | [A proof that every command keeps a rule is a question to the solver, and the solver's proofs come with certificates anyone can check](#command-proofs) |
| 2026-11-20 | [`snapshot-form-order`](#snapshot-form-order) | `rules-then-one-fact-form` | [A snapshot writes the rules, then every fact in one form, then the invariants](#snapshot-rules-before-facts) |
| 2026-11-20 | [`key-clash-told-from-rows`](#key-clash-told-from-rows) | `rows-there-are` | [Rows that break a key are kept, and the clash is told from the rows there are](#key-clash-told-from-rows) |
| 2026-11-20 | [`callback-arity`](#callback-arity) | `as-many-as-it-takes` | [A lambda takes as many arguments as it has parameters, and a callback gives a function as many as it takes](#lambda-takes-its-parameters) |
| 2026-11-20 | [`set-in-rule-bodies`](#set-in-rule-bodies) | `refused-for-outside-bindings` | [set! fails where the engine chooses the order, for a binding made outside](#set-where-the-engine-orders) |
| 2026-11-20 | [`match-fallback`](#match-fallback) | `optional` | [A match may leave out its fallback, and a case no value can reach is found without running](#match-cases-checked) |
| 2026-11-20 | [`begin-waits-as-a-whole`](#begin-waits-as-a-whole) | `whole-form-but-the-program` | [A begin waits as a whole for an expression before its last](#begin-waits-as-a-whole) |
| 2026-11-21 | [`capability-yardstick`](#capability-yardstick) | `agent-corpus-and-external-suites` | [A change to Lion is judged by its constraints first, then by what Lion can do after it, then by what that costs per capability](#improvement-judged-by-capability) |
| 2026-11-21 | [`check-selection`](#check-selection) | `picked-checks-full-before-merge` | [Agents improve Lion on branches, run the checks a change can reach, and never change what scores them](#improvement-loop-on-branches) |
| 2026-11-21 | [`complexity-measure`](#complexity-measure) | `per-capability` | [A change to Lion is judged by its constraints first, then by what Lion can do after it, then by what that costs per capability](#improvement-judged-by-capability) |
| 2026-11-21 | [`experiment-budget`](#experiment-budget) | `per-experiment-cap` | [A change to Lion is judged by its constraints first, then by what Lion can do after it, then by what that costs per capability](#improvement-judged-by-capability) |
| 2026-11-21 | [`held-out-tasks`](#held-out-tasks) | `outside-repository` | [A change to Lion is judged by its constraints first, then by what Lion can do after it, then by what that costs per capability](#improvement-judged-by-capability) |
| 2026-11-21 | [`improvement-autonomy`](#improvement-autonomy) | `branches-only` | [Agents improve Lion on branches, run the checks a change can reach, and never change what scores them](#improvement-loop-on-branches) |
| 2026-11-21 | [`improvement-instruments`](#improvement-instruments) | `frozen-during-experiment` | [Agents improve Lion on branches, run the checks a change can reach, and never change what scores them](#improvement-loop-on-branches) |
| 2026-11-21 | [`improvement-order`](#improvement-order) | `constraints-capability-cost-rate` | [A change to Lion is judged by its constraints first, then by what Lion can do after it, then by what that costs per capability](#improvement-judged-by-capability) |
| 2026-11-21 | [`scheme-fidelity`](#scheme-fidelity) | `departures-decided-and-probed` | [Lion's departures from Scheme and Racket are the exceptions a decision names, and any other difference from Scheme is a finding](#scheme-departures-listed) |
| 2026-11-21 | [`speed-constraint`](#speed-constraint) | `growth-hard-constant-soft` | [A change to Lion is judged by its constraints first, then by what Lion can do after it, then by what that costs per capability](#improvement-judged-by-capability) |
| 2026-11-21 | [`exact-numbers`](#exact-numbers) | `exact-rationals` | [Every number is exact, so what the solver proves holds of plain code](#exact-numbers) |
| 2026-11-21 | [`catch-handler-argument`](#catch-handler-argument) | `failure-record` | [Ten of the differences from Scheme that R7RS-small's cases show are departures, each for a reason Lion already has](#r7rs-departures-decided) |
| 2026-11-21 | [`cond-case-shape`](#cond-case-shape) | `one-result` | [Ten of the differences from Scheme that R7RS-small's cases show are departures, each for a reason Lion already has](#r7rs-departures-decided) |
| 2026-11-21 | [`continuation-shots`](#continuation-shots) | `one-shot` | [Ten of the differences from Scheme that R7RS-small's cases show are departures, each for a reason Lion already has](#r7rs-departures-decided) |
| 2026-11-21 | [`map-arguments`](#map-arguments) | `one-list` | [Ten of the differences from Scheme that R7RS-small's cases show are departures, each for a reason Lion already has](#r7rs-departures-decided) |
| 2026-11-21 | [`record-mutability`](#record-mutability) | `immutable` | [Ten of the differences from Scheme that R7RS-small's cases show are departures, each for a reason Lion already has](#r7rs-departures-decided) |
| 2026-11-21 | [`reentrant-force`](#reentrant-force) | `fails` | [Ten of the differences from Scheme that R7RS-small's cases show are departures, each for a reason Lion already has](#r7rs-departures-decided) |
| 2026-11-21 | [`string-positions`](#string-positions) | `utf16-code-units` | [Ten of the differences from Scheme that R7RS-small's cases show are departures, each for a reason Lion already has](#r7rs-departures-decided) |
| 2026-11-21 | [`empty-and-or`](#empty-and-or) | `true-and-false` | [Combining nothing gives what Scheme gives: and and or of no goals, and sums, products, and joins of no arguments](#scheme-identities-and-zip) |
| 2026-11-21 | [`improvement-judge`](#improvement-judge) | `published-cli` | [Every experiment on Lion is recorded in `improvement/`, a lion-reasoning record judged by the published Lion](#improvement-record) |
| 2026-11-21 | [`improvement-record`](#improvement-record) | `lion-reasoning-folder` | [Every experiment on Lion is recorded in `improvement/`, a lion-reasoning record judged by the published Lion](#improvement-record) |
| 2026-11-21 | [`commit-hook-tests`](#commit-hook-tests) | `picked-on-all-branches` | [Fast verified pipeline: drop lint on generated TS, reify plans in Lion, tier specs honestly, and close verification gaps](#fast-verified-pipeline), [A commit on an agent's branch runs the tests the change can reach, and every other commit runs them all](#hook-runs-picked-tests) |
| 2026-11-21 | [`loop-meta-score`](#loop-meta-score) | `predictions-resolved-per-hour` | [The improvement loop measures itself by the predictions it resolves per hour of checks, and its scoreboard runs the cheapest tools first](#loop-information-rate) |
| 2026-11-21 | [`empty-list-head`](#empty-list-head) | `fails` | [array/head and array/tail fail on an empty list, and func/apply spreads its last argument, as Scheme's car, cdr, and apply do](#empty-list-head-and-apply) |
| 2026-11-21 | [`func-apply-arguments`](#func-apply-arguments) | `spread-last-list` | [array/head and array/tail fail on an empty list, and func/apply spreads its last argument, as Scheme's car, cdr, and apply do](#empty-list-head-and-apply) |
| 2026-11-21 | [`lambda-rest-parameter`](#lambda-rest-parameter) | `one-name-for-all` | [A lambda written with one name for its parameters takes any number of arguments, as a list, as (lambda args body) does in Scheme](#lambda-rest-parameter) |
| 2026-11-21 | [`fixing-pays-off`](#fixing-pays-off) | `fix-or-improve` | [An experiment pays off when it fixes a problem it targets, as when it improves a score](#fixing-pays-off) |
| 2026-11-21 | [`scale-hub-join`](#scale-hub-join) | `scale-workload` | [The scale times the triangles of a graph whose nodes all link to two hubs](#scale-hub-join) |
| 2026-11-22 | [`editor-views`](#editor-views) | `graph-only` | [The graph editor keeps no outline, inspector, or source view, for now](#editor-views-not-kept) |
| 2026-11-22 | [`host-function-results`](#host-function-results) | `any-value-at-runtime` | [A host function may give any value, and plain code carries it as it is; the database and a question's answers hold data](#host-values-at-runtime) |
| 2026-11-22 | [`list-head-and-tail-names`](#list-head-and-tail-names) | `head-tail` | [A list's first item and the items after it are its head and its tail](#list-head-and-tail) |
| 2026-11-22 | [`too-few-arguments`](#too-few-arguments) | `error` | [Lion curries only when a program asks: a call with too few arguments fails](#explicit-currying-only) |
| 2026-11-22 | [`playground-api-key-storage`](#playground-api-key-storage) | `tab-memory` | [The editor's Jev playground holds the user's own API key in the tab, and its server only passes it on](#playground-key-in-the-tab) |
| 2026-11-23 | [`recursive-lambda-closing`](#recursive-lambda-closing) | `scoped-scc-block` | [Close recursive and mutually recursive lambdas into self-contained blocks for rules and snapshots](#recursive-lambda-snapshots) |
| 2026-11-28 | [`negation-through-recursion`](#negation-through-recursion) | `well-founded-semantics` | [Pure recursive negation uses well-founded semantics, and list folds induct by snoc](#well-founded-and-fold-induction) |
| 2026-11-28 | [`repl-live-server-transport`](#repl-live-server-transport) | `cors-direct-client` | [Fold Map Graph Editor connects to live lion serve over CORS-enabled HTTP and SSE](#repl-live-server) |
| 2026-11-28 | [`custom-relation-merge-lambdas`](#custom-relation-merge-lambdas) | `solver-certified-aci` | [Lambda return contracts, solver-certified ACI merge lambdas, two-state action invariants, and worst-case optimal multi-way joins](#contracts-aci-merges-action-invariants-wcoj) |
| 2026-11-28 | [`lambda-return-contracts`](#lambda-return-contracts) | `optional-fourth-element-callee-blame` | [Lambda return contracts, solver-certified ACI merge lambdas, two-state action invariants, and worst-case optimal multi-way joins](#contracts-aci-merges-action-invariants-wcoj) |
| 2026-11-28 | [`multi-way-join-execution`](#multi-way-join-execution) | `generic-join-variable-intersection` | [Lambda return contracts, solver-certified ACI merge lambdas, two-state action invariants, and worst-case optimal multi-way joins](#contracts-aci-merges-action-invariants-wcoj) |
| 2026-11-28 | [`two-state-action-invariants`](#two-state-action-invariants) | `was-goal-form` | [Lambda return contracts, solver-certified ACI merge lambdas, two-state action invariants, and worst-case optimal multi-way joins](#contracts-aci-merges-action-invariants-wcoj) |
| 2026-11-28 | [`constrained-decoding-program-schema`](#constrained-decoding-program-schema) | `dynamic-database-aware-json-schema` | [Constrained-decoding Lion program JSON Schema and TLA+ / frontier capability suites](#constrained-decoding-schema-and-tla-suite) |
| 2026-11-28 | [`quorum-wal-consensus`](#quorum-wal-consensus) | `in-memory-raft-over-journal-with-pluggable-transport` | [Quorum WAL consensus and live Prolly Merkle diff & peer sync in @lionlang/repl](#quorum-wal-and-repl-prolly-diff) |
| 2026-11-29 | [`euf-congruence-closure-and-lemma-chaining`](#euf-congruence-closure-and-lemma-chaining) | `ackermann-nelson-oppen-plus-weakmap-lemma-chaining` | [EUF congruence closure, compositional lemma chaining, and strong remainder induction](#lean4-euf-lemmas-strong-induction) |
| 2026-11-29 | [`tla-liveness-fairness-and-refinement`](#tla-liveness-fairness-and-refinement) | `emerson-lei-scc-fair-cycles-with-kernel-certificates` | [TLA+ temporal liveness under weak/strong fairness, stuttering-invariant refinement, and symmetry reduction](#tla-liveness-fairness-refinement) |
| 2026-11-29 | [`quorum-durability-and-prolly-install-snapshot`](#quorum-durability-and-prolly-install-snapshot) | `object-store-quorum-state-and-prolly-install-snapshot` | [Crash-durable Quorum WAL persistence and Prolly InstallSnapshot catch-up](#quorum-durability-and-prolly-snapshot) |
| 2026-11-29 | [`hotspot-simplification-and-message-rule-coverage`](#hotspot-simplification-and-message-rule-coverage) | `simplify-top-hotspots-and-zero-unread-messages` | [Core hotspot simplification, 100% message-rule coverage, and Lean 4 / TLA+ research probe refresh](#core-simplification-messages-and-probes) |
| 2026-11-29 | [`auto-ontology-guardrails-and-semantic-layer`](#auto-ontology-guardrails-and-semantic-layer) | `first-class-relation-ontology-guardrails-and-ossie-interchange` | [Auto-Ontology guardrails, semantic ontology layer, empty-result probing, and Apache Ossie interchange](#auto-ontology-guardrails-and-semantic-layer) |
| 2026-11-29 | [`symbolic-verification-frontiers-and-spine-pushdown`](#symbolic-verification-frontiers-and-spine-pushdown) | `native-kernel-certified-invariant-bmc-simp-sat-and-spine-semijoin-pushdown` | [LionClient ontology SDK, REPL Ontology & Guardrails UI, symbolic BMC/invariant/simp/SAT provers, and RelationSpine semi-join pushdown](#sdk-repl-ontology-symbolic-bmc-simp-sat-spine-pushdown) |
| 2026-11-29 | [`lion-dogfooding-policy-mcp-protocols-lint-spine-agent`](#lion-dogfooding-policy-mcp-protocols-lint-spine-agent) | `declarative-lion-rules-for-policy-lint-protocols-mcp-and-agent-memory` | [Dogfooding Lion across repo policy, workspace MCP brain, core protocol proofs, declarative join-fanout lint, LsmSpine reach-map, and agent memory](#lion-dogfooding-policy-mcp-protocols-lint-spine-agent) |
| 2026-11-29 | [`dpllt-smt-strict-typecheck-docs-gates-disk-spine`](#dpllt-smt-strict-typecheck-docs-gates-disk-spine) | `native-dpllt-smt-precommit-typecheck-and-static-docs-coverage-gates` | [Native DPLL(T) SMT solver, nonlinear inductive invariants, pre-commit typecheck/docs gates, and persistent on-disk LsmSpine reach map](#dpllt-smt-strict-typecheck-docs-gates-disk-spine) |
| 2026-11-29 | [`smt-arrays-kinduction-proof-inspector-policy-ceiling`](#smt-arrays-kinduction-proof-inspector-policy-ceiling) | `kernel-checked-arrays-kinduction-proof-inspector-and-complexity-policy-gate` | [Theory of Arrays & Records in DPLL(T), automated k-induction, SMT-COMP/ontology suites, REPL Proof Inspector, and complexity/message-rule policy gates](#smt-arrays-kinduction-proof-inspector-policy-ceiling) |
| 2026-11-29 | [`smt-forall-pdr-complexity-14-and-public-ui-artifacts`](#smt-forall-pdr-complexity-14-and-public-ui-artifacts) | `forall-ematching-pdr-strengthening-ceiling-14-and-standalone-lion-ui-artifacts` | [SMT forall E-matching, CTI-guided PDR-lite invariant strengthening, complexity ceiling 14, and standalone public Lion UI artifacts](#smt-forall-pdr-complexity-14-and-public-ui-artifacts) |
| 2026-11-30 | [`lean-tla-wave2-verification-engine`](#lean-tla-wave2-verification-engine) | `in-memory-kernel-checked-lean-tla-wave2` | [Lean 4 & TLA+ Wave 2: kernel claim binding, LRAT SAT, SMT bit-vectors/ADTs/extensionality, IC3/PDR with Farkas interpolation, symbolic ranking liveness, general LTL, proof/calc, and proof/trace](#lean-tla-wave2) |
| 2026-11-30 | [`docs-source-format`](#docs-source-format) | `lion-programs-diataxis` | [Author all Lion documentation as Lion programs under Diátaxis in docs-model/](#lion-diataxis-docs) |
| 2026-11-30 | [`verified-lion-to-typescript-self-hosting`](#verified-lion-to-typescript-self-hosting) | `lion-specs-proved-with-proof-valid-and-self-hosted-ts-compiler` | [Proof-kernel soundness hardening, verified Lion-to-TypeScript extraction, and self-hosted compiler bootstrap](#self-hosting-verified-kernel) |
| 2026-11-30 | [`conjunction-cases-proofs-and-full-verified-proof-kernel`](#conjunction-cases-proofs-and-full-verified-proof-kernel) | `prove-top-level-conjunctions-into-cases-and-extract-remaining-5-proof-kernels` | [Conjunction proof certificates and five additional verified Lion-to-TypeScript proof-kernel modules](#complete-verified-proof-kernel) |
| 2026-11-30 | [`lean-lion-ts-codegen-and-full-kinded-verifier-extraction`](#lean-lion-ts-codegen-and-full-kinded-verifier-extraction) | `static-cast-elision-shared-get-helper-and-extract-sos-dpll-t-invariant-wire-kernels` | [Lean Lion-to-TypeScript codegen, single-conjunct proof unwrapping, and four verified verifier/wire kernels](#lean-codegen-and-full-verifier-extraction) |
| 2026-11-30 | [`hundred-verified-theorems-typed-params-and-core-deduplication`](#hundred-verified-theorems-typed-params-and-core-deduplication) | `extract-sandbox-envelope-calendar-kernels-and-consolidate-cross-file-duplicates` | [100 verified Lion theorems across 25 specs, typed compiler params, and core deduplication](#hundred-theorems-and-core-deduplication) |
| 2026-11-30 | [`prolly-kernel-type-aware-codegen-and-core-consolidation`](#prolly-kernel-type-aware-codegen-and-core-consolidation) | `upgrade-compiler-type-inference-extract-prolly-kernel-and-consolidate-logic-duplicates` | [Verified prolly-kernel, type-aware Lion->TS codegen, and core logic consolidation](#prolly-kernel-type-aware-codegen-and-core-consolidation) |
| 2026-11-30 | [`verified-kernels-below-main-baseline`](#verified-kernels-below-main-baseline) | `merge-guards-in-compiler-extract-three-kernels-and-compact-core-below-main` | [29 verified Lion kernels (112 theorems), guard-merging compiler, and core compacted below main baseline](#verified-kernels-below-main-baseline) |
| 2026-11-30 | [`verified-kernels-complexity-below-main`](#verified-kernels-complexity-below-main) | `upgrade-compiler-extract-four-kernels-and-consolidate-core-below-main` | [33 verified Lion kernels (124 theorems), compiler upgrades, and all core complexity metrics below main](#verified-kernels-complexity-below-main) |
| 2026-11-30 | [`verified-kernels-37-specs-bootstrap-and-core-below-main`](#verified-kernels-37-specs-bootstrap-and-core-below-main) | `upgrade-tail-and-concat-codegen-extract-four-kernels-and-consolidate-core` | [37 verified Lion kernels (138 theorems), simultaneous tail-recursion & concat codegen, and deeper core complexity reduction](#verified-kernels-37-specs-bootstrap-and-core-below-main) |
| 2026-11-30 | [`runtime-conformance-and-core-consolidation`](#runtime-conformance-and-core-consolidation) | `complete-weights-proof-trace-conformance-and-consolidate-core-cleanly` | [Weights proof/trace runtime conformance and behavior-preserving consolidation across @lionlang/core](#runtime-conformance-and-core-consolidation) |
| 2026-11-30 | [`compiler-v3-and-wave1-whole-modules`](#compiler-v3-and-wave1-whole-modules) | `upgrade-self-hosted-compiler-to-v3-and-generate-whole-core-modules` | [Self-hosted Lion-to-TS compiler v3 lowering and Wave 1 whole-module generation](#compiler-v3-and-wave1-whole-modules) |
| 2026-11-30 | [`wave2-whole-core-modules`](#wave2-whole-core-modules) | `generate-10-core-algorithmic-and-runtime-modules-from-lion` | [Wave 2 whole-module Lion generation across 10 core logic and evaluation modules](#wave2-whole-core-modules) |
| 2026-12-01 | [`core-consolidation-before-wave3`](#core-consolidation-before-wave3) | `consolidate-all-four-core-clusters-before-wave3-lion-generation` | [Deep behavior-preserving consolidation across @lionlang/core before Wave 3 Lion generation](#core-consolidation-before-wave3) |
| 2026-12-01 | [`self-hosted-compiler-v4-full-core-generation`](#self-hosted-compiler-v4-full-core-generation) | `generate-98-percent-of-core-from-verified-lion-specs-via-compiler-v4` | [Self-hosted Lion compiler v4.0 and 98.33% verified Lion-to-TypeScript generation of @lionlang/core](#self-hosted-compiler-v4-full-core-generation) |
| 2026-12-01 | [`honest-spec-verification-tiers`](#honest-spec-verification-tiers) | `explicit-tiers-with-policy-ratchet` | [Fast verified pipeline: drop lint on generated TS, reify plans in Lion, tier specs honestly, and close verification gaps](#fast-verified-pipeline) |
| 2026-12-01 | [`plans-as-executable-lion-records`](#plans-as-executable-lion-records) | `reify-plans-in-history-notes-with-probes` | [Fast verified pipeline: drop lint on generated TS, reify plans in Lion, tier specs honestly, and close verification gaps](#fast-verified-pipeline) |
| 2026-12-01 | [`ui-ux-formal-verification-architecture`](#ui-ux-formal-verification-architecture) | `two-layer-proof-gated-ir` | [Formal UI/UX verification, skill calibration, proof-gated React/HTML compilation, and generic browser physics oracle](#ui-ux-formal-verification) |
| 2026-12-01 | [`chase-same-premise-verification`](#chase-same-premise-verification) | `allow-well-formed-existential-unknown-same-pairs` | [TPTP-driven SMT soundness, FOF/EPR quantifier engine, chase proof verification, and TPTP capability suite](#tptp-smt-soundness-and-fof-epr) |
| 2026-12-01 | [`smt-fof-epr-quantifier-engine`](#smt-fof-epr-quantifier-engine) | `predicates-functional-skolem-multitrigger-epr-in-dpllt` | [TPTP-driven SMT soundness, FOF/EPR quantifier engine, chase proof verification, and TPTP capability suite](#tptp-smt-soundness-and-fof-epr) |
| 2026-12-01 | [`smt-sound-unknown-and-ematch-pruning`](#smt-sound-unknown-and-ematch-pruning) | `sound-unknown-with-pruned-triggers-and-guarded-nelson-oppen` | [TPTP-driven SMT soundness, FOF/EPR quantifier engine, chase proof verification, and TPTP capability suite](#tptp-smt-soundness-and-fof-epr) |
| 2026-12-01 | [`bounded-egraph-equality-saturation-for-ueq`](#bounded-egraph-equality-saturation-for-ueq) | `bidirectional-egraph-saturation-with-axiom-bound-certificates` | [Complete EPR finite-Herbrand satisfiability (FNT) and bounded E-graph equality saturation (UEQ)](#tptp-epr-fnt-and-ueq-saturation) |
| 2026-12-01 | [`complete-epr-finite-herbrand-decision`](#complete-epr-finite-herbrand-decision) | `exhaustive-herbrand-grounding-for-function-free-epr` | [Complete EPR finite-Herbrand satisfiability (FNT) and bounded E-graph equality saturation (UEQ)](#tptp-epr-fnt-and-ueq-saturation) |
| 2026-12-01 | [`additive-relation-evolution-syntax`](#additive-relation-evolution-syntax) | `relation-backfill-option` | [Adopt NVIDIA AutoFA mechanisms across metrics, core specs, and CLI ingestion](#autofa-adoption) |
| 2026-12-01 | [`autofa-metrics-in-lion`](#autofa-metrics-in-lion) | `lion-native-failure-analysis-and-cheating-screen` | [Adopt NVIDIA AutoFA mechanisms across metrics, core specs, and CLI ingestion](#autofa-adoption) |
| 2026-12-01 | [`bounded-regex-and-proxy-lint`](#bounded-regex-and-proxy-lint) | `verified-static-redos-kernel-and-maxlength-option` | [Adopt NVIDIA AutoFA mechanisms across metrics, core specs, and CLI ingestion](#autofa-adoption) |
| 2026-12-01 | [`declarative-ingestion-findings`](#declarative-ingestion-findings) | `non-aborting-typed-findings-relation` | [Adopt NVIDIA AutoFA mechanisms across metrics, core specs, and CLI ingestion](#autofa-adoption) |
| 2026-12-01 | [`deep-query-in-assuming-and-ergonomic-diagnostics`](#deep-query-in-assuming-and-ergonomic-diagnostics) | `emit-question-for-query-plus-aggregate-lint-cross-module-suggestions-and-refines-arity-check` | [Developer ergonomics, extraction safety, deep query-in-assuming integration, and fast verification tooling](#dev-ergonomics-and-tooling) |
| 2026-12-01 | [`fast-deterministic-verification-loops`](#fast-deterministic-verification-loops) | `cached-commit-sources-batched-invariants-warmed-docs-and-shared-reach-map` | [Developer ergonomics, extraction safety, deep query-in-assuming integration, and fast verification tooling](#dev-ergonomics-and-tooling) |
| 2026-12-01 | [`hardened-atomic-extraction-and-diagnostics`](#hardened-atomic-extraction-and-diagnostics) | `atomic-syntax-checked-extraction-with-statement-roots-and-enclosing-names` | [Developer ergonomics, extraction safety, deep query-in-assuming integration, and fast verification tooling](#dev-ergonomics-and-tooling) |
| 2026-12-01 | [`regen-workflow-glob-probes-and-friction-feedback`](#regen-workflow-glob-probes-and-friction-feedback) | `one-command-regen-glob-repo-files-and-agents-friction-prompt` | [Developer ergonomics, extraction safety, deep query-in-assuming integration, and fast verification tooling](#dev-ergonomics-and-tooling) |
| 2026-12-01 | [`datomic-datascript-architecture`](#datomic-datascript-architecture) | `db-stdlib-plus-transparent-engine-upgrades` | [Adopt Datomic and DataScript mechanisms over Lion's n-ary relations: db/* pull, temporal views, reified transactions, filter views, excision, ordered range indexes, lazy Prolly restore, TxReport deltas, and query-stats](#datomic-datascript-architecture) |
| 2026-12-01 | [`extract-spec-call-arity-validation`](#extract-spec-call-arity-validation) | `validate-local-and-imported-spec-call-arities-before-emit` | [Spec call-arity extraction guard, linear history page indexing, shared pre-commit reach map, and resilient behavioral probes](#extract-arity-history-perf-and-behavioral-probes) |
| 2026-12-01 | [`linear-history-outputs-and-shared-pre-commit-hook`](#linear-history-outputs-and-shared-pre-commit-hook) | `from-entries-sort-partition-and-pre-indexed-topic-tables-in-lion-plus-shared-reach-pre-commit` | [Spec call-arity extraction guard, linear history page indexing, shared pre-commit reach map, and resilient behavioral probes](#extract-arity-history-perf-and-behavioral-probes) |
| 2026-12-01 | [`resilient-behavioral-and-structural-probes`](#resilient-behavioral-and-structural-probes) | `regex-and-structural-probes-documented-in-guidelines` | [Spec call-arity extraction guard, linear history page indexing, shared pre-commit reach map, and resilient behavioral probes](#extract-arity-history-perf-and-behavioral-probes) |
| 2026-12-01 | [`array-group-by-stdlib-primitive`](#array-group-by-stdlib-primitive) | `add-linear-array-group-by-to-core-stdlib` | [Biome JSON exclusion, per-area probes directory, array/group-by stdlib primitive, Vitest caching with load-aware workers, and automatic pre-commit reach-map seeding](#probes-split-group-by-vitest-cache-and-reach-seed) |
| 2026-12-01 | [`biome-excludes-json-files`](#biome-excludes-json-files) | `exclude-json-files-from-biome` | [Biome JSON exclusion, per-area probes directory, array/group-by stdlib primitive, Vitest caching with load-aware workers, and automatic pre-commit reach-map seeding](#probes-split-group-by-vitest-cache-and-reach-seed) |
| 2026-12-01 | [`per-area-research-probes-directory`](#per-area-research-probes-directory) | `split-probes-into-per-area-files-with-fallback` | [Biome JSON exclusion, per-area probes directory, array/group-by stdlib primitive, Vitest caching with load-aware workers, and automatic pre-commit reach-map seeding](#probes-split-group-by-vitest-cache-and-reach-seed) |
| 2026-12-01 | [`vitest-fs-cache-load-aware-workers-and-lazy-reach-seed`](#vitest-fs-cache-load-aware-workers-and-lazy-reach-seed) | `shared-vitest-cache-and-lazy-pre-commit-reach-seeding` | [Biome JSON exclusion, per-area probes directory, array/group-by stdlib primitive, Vitest caching with load-aware workers, and automatic pre-commit reach-map seeding](#probes-split-group-by-vitest-cache-and-reach-seed) |
| 2026-12-02 | [`unified-site-navigation-and-generated-landing`](#unified-site-navigation-and-generated-landing) | `shared-site-catalog-generated-index-and-single-studio-runtime` | [Unify lionlang.dev navigation, generate docs/index.html from the site catalog, and consolidate all 19 live apps into Lion Studio](#unified-website-and-studio-bridge) |
| 2026-12-02 | [`docs-cpu-time-budget`](#docs-cpu-time-budget) | `cpu-usage-budget-with-hard-wall-cap` | [CPU-gated docs speed checks, merge-safe regen and history, bare-global extraction guard, and shared reach map sync](#dev-ergonomics-friction-fixes) |
| 2026-12-02 | [`extract-bare-global-constructor-guard`](#extract-bare-global-constructor-guard) | `reject-unshadowed-bare-js-global-heads-before-emit` | [CPU-gated docs speed checks, merge-safe regen and history, bare-global extraction guard, and shared reach map sync](#dev-ergonomics-friction-fixes) |
| 2026-12-02 | [`history-merge-head-support`](#history-merge-head-support) | `union-head-and-merge-head-during-in-progress-merge` | [CPU-gated docs speed checks, merge-safe regen and history, bare-global extraction guard, and shared reach map sync](#dev-ergonomics-friction-fixes) |
| 2026-12-02 | [`reach-map-newest-sync-and-status`](#reach-map-newest-sync-and-status) | `select-newest-map-sync-to-common-dir-and-expose-status` | [CPU-gated docs speed checks, merge-safe regen and history, bare-global extraction guard, and shared reach map sync](#dev-ergonomics-friction-fixes) |
| 2026-12-02 | [`regen-resolve-generated-conflicts`](#regen-resolve-generated-conflicts) | `spec-derived-regen-cli-with-resolve-generated-flag` | [CPU-gated docs speed checks, merge-safe regen and history, bare-global extraction guard, and shared reach map sync](#dev-ergonomics-friction-fixes) |
| 2026-12-02 | [`ui-grid-cell-overflow-proof-and-containment`](#ui-grid-cell-overflow-proof-and-containment) | `responsive-grid-css-plus-static-cell-fit-proof-and-container-overflow-oracle` | [Close UI grid-cell text overflow with responsive CSS containment, static Datalog/SMT cell-fit proofs, and browser container-overflow oracle verification](#ui-cell-overflow-proof-and-containment) |
| 2026-12-02 | [`extract-transpiler-strict-mode-validation`](#extract-transpiler-strict-mode-validation) | `bun-transpiler-transform-sync-before-write` | [Bun.Transpiler strict-mode extraction guard, stale-mutation policy ratchet, and incremental reach-map refresh](#transpiler-extract-guard-mutation-ratchet-and-incremental-reach) |
| 2026-12-02 | [`incremental-affected-reach-map-refresh`](#incremental-affected-reach-map-refresh) | `retrace-only-affected-and-new-tests-via-map-changed` | [Bun.Transpiler strict-mode extraction guard, stale-mutation policy ratchet, and incremental reach-map refresh](#transpiler-extract-guard-mutation-ratchet-and-incremental-reach) |
| 2026-12-02 | [`mutation-catalog-refresh-and-stale-ratchet`](#mutation-catalog-refresh-and-stale-ratchet) | `refresh-mutations-and-enforce-monotonic-stale-ceiling-in-policy` | [Bun.Transpiler strict-mode extraction guard, stale-mutation policy ratchet, and incremental reach-map refresh](#transpiler-extract-guard-mutation-ratchet-and-incremental-reach) |
| 2026-12-02 | [`ui-universal-overflow-containment-and-oracle-gate`](#ui-universal-overflow-containment-and-oracle-gate) | `universal-css-containment-plus-datalog-stylesheet-proof-glyph-oracle-and-all-apps-gate` | [Eliminate all UI text and container overflows permanently with universal CSS containment, static Datalog stylesheet proofs, universal text-glyph browser oracle, and an all-apps CI browser gate](#ui-universal-overflow-containment-and-oracle-gate) |
| 2026-12-02 | [`reach-trace-timeout-scaling`](#reach-trace-timeout-scaling) | `scale-timeouts-only-under-v8-reach-tracing` | [V8 reach-trace timeout scaling and single-command regen history convergence](#trace-timeout-scaling-and-regen-convergence) |
| 2026-12-02 | [`regen-history-convergence-pass`](#regen-history-convergence-pass) | `conditional-single-convergence-retry-when-history-outputs-changed` | [V8 reach-trace timeout scaling and single-command regen history convergence](#trace-timeout-scaling-and-regen-convergence) |
| 2026-12-02 | [`biome-exclude-json-files`](#biome-exclude-json-files) | `exclude-all-json-files-from-biome-and-pre-commit-ultracite` | [Exclude .json files from Ultracite and Biome analysis](#biome-exclude-json-files) |
| 2026-12-02 | [`history-plan-schema-validation`](#history-plan-schema-validation) | `validate-plan-claims-against-frame-schema` | [Validate plan claims and probes against 01-frame.src.json in history plan and drop stale docs/lion-ui.js from regen](#history-plan-schema-validation) |
| 2026-12-02 | [`affected-non-runtime-root-files`](#affected-non-runtime-root-files) | `exclude-declared-non-runtime-root-files-in-affected-rules` | [Exclude non-runtime root files from affected blast radius and shard interop grid tests](#affected-root-and-grid-sharding) |
| 2026-12-02 | [`grid-sharding-and-slow-test-headroom`](#grid-sharding-and-slow-test-headroom) | `shard-grid-property-and-use-trace-scaled-timeouts` | [Exclude non-runtime root files from affected blast radius and shard interop grid tests](#affected-root-and-grid-sharding) |
| 2026-12-02 | [`research-single-process-replay-and-ontology`](#research-single-process-replay-and-ontology) | `single-cli-batch-replay-and-decision-coupled-ontology` | [Single-process batch replay in lion-research and decision-coupled research ontology](#research-single-process-replay-and-ontology) |
| 2026-12-02 | [`why-suspended-lambda-affected-only-and-docs-build`](#why-suspended-lambda-affected-only-and-docs-build) | `treat-suspended-lambdas-like-functions-in-has-unbound-plus-affected-only-and-turbo-docs` | [Fix why with suspended lambdas (db/as-of), add affected --map --only, scale grid.test.ts timeout under load, and auto-build dependencies in bun run docs](#why-suspended-lambda-affected-only-and-docs-build) |
| 2026-12-02 | [`alexnot-tradeoff-adjusted-adoption`](#alexnot-tradeoff-adjusted-adoption) | `agent-codelets-and-metrics-synthesis-libraries-outside-core` | [Adopt tradeoff-adjusted AlexNot mechanisms across @lionlang/agent and @lionlang/metrics without bloating @lionlang/core](#alexnot-adoption) |

<a id="program-representation"></a>

## program-representation

Now: `json-value`.

- 2025-12-03 `program-representation`: `json-value` over `own-reader`: "A program is a JSON value, and the evaluator takes that value as it is." (`json-programs.json`)

<a id="json-programs"></a>

### A Lion program is a JSON value, evaluated as it is, with no parser of its own

Recorded 2025-12-03 in `history/notes/json-programs.json`.

**Context.** The first commit, in December 2025, began an evaluator for a Lisp written in JSON. A Lisp needs literals, names, and lists of code, and a reader that turns program text into them. JSON already has numbers, booleans, `null`, strings, arrays, and records, and every language can read it.

**Decision.** A program is a JSON value, and the evaluator takes that value as it is. Numbers, booleans, and `null` are themselves. A string is the value bound to it in the environment, and the string itself when nothing is bound to it. An array is a special form, such as `["quote", ["+", 1, 2]]`, or a call: its elements are evaluated, and when the first value is a function it is called with the others. A record keeps its keys and evaluates each of its values. `run(program, environment)` checks any value against the schema of a Lion expression and then evaluates it.

**Consequences.** Lion has no reader and no syntax of its own: `JSON.parse` reads a program, and a program can be loaded from a file, an API, or a database, generated by another program, and compared like any other JSON. Whether a string is a name or text depends on the environment it meets, so `"x"` is `10` where `x` is bound to `10` and the text `"x"` everywhere else. A record such as `{"sum": ["math/+", "x", "y"], "product": ["math/*", "x", "y"]}` computes several results at once and keeps their keys.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `program-representation`: `json-value`. "A program is a JSON value, and the evaluator takes that value as it is."
- Holds when Lion is run: `record-expression-keys` is `preserved`. "A record keeps its keys and evaluates each of its values."
- Stated, not checked by running Lion: `program-reader` is `json-parse`. "Lion has no reader and no syntax of its own: `JSON.parse` reads a program"
- Holds when Lion is run: `run-input-validation` is `lion-expression-schema`. "`run(program, environment)` checks any value against the schema of a Lion expression and then evaluates it."
- Holds when Lion is run: `run` exists. "`run(program, environment)` checks any value against the schema of a Lion expression and then evaluates it."
- Holds when Lion is run: rule `json-programs` holds. "A Lion program is a JSON value, evaluated as it is, with no parser of its own"
- Holds when Lion is run: rule `strings-are-references` holds. "A string is the value bound to it in the environment, and the string itself when nothing is bound to it."
- Holds when Lion is run: `non-string-primitive` is `itself`. "Numbers, booleans, and `null` are themselves."
- Holds when Lion is run: `bound-string` is `bound-value`. "`"x"` is `10` where `x` is bound to `10` and the text `"x"` everywhere else"
- Holds when Lion is run: `unbound-string` is `itself`. "`"x"` is `10` where `x` is bound to `10` and the text `"x"` everywhere else"
- Holds when Lion is run: `array-first-element-function` is `function-call`. "when the first value is a function it is called with the others"
- Holds when Lion is run: `call-argument-evaluation` is `before-call`. "its elements are evaluated, and when the first value is a function it is called with the others"
- Holds when Lion is run: `record-expression` is `values-evaluated`. "A record keeps its keys and evaluates each of its values."

<a id="evaluation-error-representation"></a>

## evaluation-error-representation

Now: `tagged-errors`.

- 2025-12-11 `evaluation-error-representation`: `tagged-errors` over `thrown-exceptions`, was `parse-error`: "Errors are tagged values, such as `InvalidFunctionCallError`, that a host catches by tag." (`1c16813`, `evaluate-with-effect.json`)
- 2025-12-29 `evaluation-error-representation`: `parse-error` over `tagged-errors`: "export type EvaluateResult = Effect.Effect<unknown, ParseError, LionEnvironment>;" (`a77ea71`)

<a id="evaluate-with-effect"></a>

### The evaluator is written with Effect, and evaluating a program gives an Effect

Recorded 2025-12-11 in `history/notes/evaluate-with-effect.json`.

**Context.** The first evaluator, in December 2025, was a plain recursive TypeScript function. It took the environment as a plain object, library functions were plain functions, and it threw `Error("Invalid expression")` when `eval` met a value that was not an expression.

**Decision.** In December 2025 the evaluator was rewritten with Effect. Evaluating an expression returns an `Effect`, and a failure is a value in its error channel instead of a thrown exception. The environment is a service the evaluation reads from its context, holding a `Ref` of the bindings. `Match` dispatches on the kind of expression, and `Schema` says what a Lion expression and a Lion value are. Library functions return Effects too. `run(program, environment)` decodes the program, evaluates it, and provides the environment.

**Consequences.** A host runs a Lion program as it runs any Effect, for example `Effect.runPromise(run(program, stdlib))`, so `@lionlang/core` depends on `effect` and its users meet Effect in its API. Errors are tagged values, such as `InvalidFunctionCallError`, that a host catches by tag. A host function may return a plain value or an Effect, and a call wraps a plain value. In March 2026 the evaluator's `Effect.gen` blocks were rewritten as pipelines of `pipe`, `Match`, and `Effect.flatMap`; later code uses both styles.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `evaluation-library`: `effect`. "In December 2025 the evaluator was rewritten with Effect."
- Holds when Lion is run: `host-function-non-effect-return` is `auto-wrapped`. "A host function may return a plain value or an Effect, and a call wraps a plain value."
- Holds when Lion is run: `host-function-returns-plain-value` is `value`. "A host function may return a plain value or an Effect, and a call wraps a plain value."
- Holds when Lion is run: rule `evaluate-with-effect` holds. "The evaluator is written with Effect, and evaluating a program gives an Effect"
- Holds when Lion is run: `evaluate-result` is `effect`. "Evaluating an expression returns an `Effect`, and a failure is a value in its error channel instead of a thrown exception."
- Stated, not checked by running Lion: decided `evaluation-error-representation`: `tagged-errors`. "Errors are tagged values, such as `InvalidFunctionCallError`, that a host catches by tag."
- Holds when Lion is run: `evaluate-environment` is `effect-service`. "The environment is a service the evaluation reads from its context, holding a `Ref` of the bindings."
- Replaced by a later word: decided `evaluator-design`: `match-dispatch`. "`Match` dispatches on the kind of expression"
- Stated, not checked by running Lion: decided `host-entry-point`: `run`. "`run(program, environment)` decodes the program, evaluates it, and provides the environment."
- Holds when Lion is run: `run` exists. "`run(program, environment)` decodes the program, evaluates it, and provides the environment."
- Holds when Lion is run: `effect` exists. "`@lionlang/core` depends on `effect`"

<a id="evaluation-library"></a>

## evaluation-library

Now: `effect`.

- 2025-12-11 `evaluation-library`: `effect` over `plain-typescript`: "In December 2025 the evaluator was rewritten with Effect." (`57ac08c`, `evaluate-with-effect.json`)

<a id="evaluator-design"></a>

## evaluator-design

Now: `compile-to-direct-style`.

- 2025-12-11 `evaluator-design`: `match-dispatch`: "`Match` dispatches on the kind of expression" (`b1e3f0e`, `evaluate-with-effect.json`)
- 2026-11-18 `evaluator-design`: `compile-to-direct-style` over `match-dispatch`, was `match-dispatch`: "An expression is compiled to a JavaScript function of the scope it runs in, and a special form is told apart when its expression is compiled, not each time it runs." (`compiled-evaluation.json`)

<a id="compiled-evaluation"></a>

### Lion compiles an expression to a function that runs in direct style, and enters Effect only where a node needs it

Recorded 2026-11-18 in `history/notes/compiled-evaluation.json`.

**Context.** Until 0.13.0 the evaluator walked an expression each time it ran and built an Effect for every node: a name was read from a `Ref` through an Effect, a call ran in `Effect.gen` with its parts gathered by `Effect.all`, and each array was checked against the shape of its special form, with its whole subtree, every time it ran. Plain code paid for all of it. On 0.13.0, fib(17) through a recursive lambda took 50 ms, and a loop of 1,000,000 tail calls took 14.4 s and 4.4 GB of memory, since each call kept a frame on the heap. Research into what to improve in Lion found that compiling to closures alone gains 30 to 50 percent (Feeley and Lapalme 1987), that direct style ran 76.2 times as fast as runtime effect handlers on Koka's JavaScript backend (Xie et al. 2020), that continuation-passing style and generators make JavaScript 3 and 2 times slower than direct style (Stopify, Baxter et al. 2018), and that inlining binds at join points keeps tail calls (Xie et al. 2021).

**Decision.** An expression is compiled to a JavaScript function of the scope it runs in, and a special form is told apart when its expression is compiled, not each time it runs. The compiled function runs in direct style and returns the expression's value. Where a node needs Effect, because a host function returns an Effect that is not done yet, a question goes to the logic database, a call waits for a logic variable, or something fails, it returns the rest of the evaluation as an Effect, and the nodes around it go on inside that Effect. A lambda's body is compiled the first time the lambda is called and kept with the lambda; nothing else keeps compiled code, and the forms that read or change the logic database evaluate their parts as they run. A scope holds its bindings in a `Map` that compiled code reads and writes right away. A library function whose arguments check right away gives a finished Effect, whose value compiled code takes without running it. A call between Lion functions uses the JavaScript stack, and a call more than 100 calls deep starts again at the bottom of the stack, in Effect's run loop. `evaluate` and `run` still give Effects, and a Lion function that host code calls still returns one.

**Consequences.** fib(17) takes 3.8 ms instead of 50 ms, and `array/map` and `array/reduce` over 20,000 items about 19 ms instead of 135 ms; rules, aggregates, and questions mostly run 1.1 to 2.4 times as fast, since they evaluate what they hold through the same code, while adding 300 rules one form at a time and finding every path along a chain of 150 ran at 0.8 to 1.1 times their old speed from run to run, where the logic engine does nearly all the work. A call in tail position keeps nothing of the call it is in, so a loop of 1,000,000 tail calls takes 0.5 s and 9 MB, and a call that is not in tail position can still nest as deep as memory allows. A tail position is a lambda's body, and the result of a `cond` case and the last expression of a `begin` that are in one. The core grew by 377 lines of code, 3.2 percent. Host code that read a scope through `Ref.get(environment.bindingsRef)` reads `environment.bindings`, a `Map`, or calls `lookup`; `getBinding` and `setLocalBinding` are gone, `makeEnvironment`, `setGlobalBinding`, and `boundNames` give their result instead of an Effect, and a plain special form's module exports a compiler, such as `compileCond`, in place of an evaluator. The interpreter that the compiler replaced is kept in the tests as the model it is checked against. The logic engine still evaluates what a rule holds as it did: compiling rule bodies waits for the rework of how the engine follows changes.

**Alternatives considered.**

- Compile to closures that each still return an Effect. The cost was binding an Effect at every node, not walking the JSON, and closure compilation alone gained 30 to 50 percent where it was measured.
- Keep every compiled expression in a cache keyed by the expression. A program of 100,000 facts then held 100,000 compiled calls, and its peak memory grew from 68 MB to 180 MB; code that runs again is in a lambda's body, which keeps its own.
- Run calls in continuation-passing style or as generators, to keep the stack short. Both make JavaScript 2 to 3 times slower than direct style, and starting again at the bottom of the stack every 100 calls costs nothing measurable.
- Return an object for each tail call and make the calls in a loop. That makes an object for every tail call; starting again at the bottom of the stack gives tail calls in constant memory without one.
- Resolve each name to a slot of its scope when the expression is compiled. A string is a name only when something is bound to it when it runs, and `define` binds names while a program runs, so a name is looked up when it runs.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `evaluator-design`: `compile-to-direct-style`. "An expression is compiled to a JavaScript function of the scope it runs in, and a special form is told apart when its expression is compiled, not each time it runs."
- Holds when Lion is run: `getBinding` is removed. "`getBinding` and `setLocalBinding` are gone"
- Replaced by a later word: `setLocalBinding` is removed. "`getBinding` and `setLocalBinding` are gone"
- Holds when Lion is run: `compile` exists. "An expression is compiled to a JavaScript function of the scope it runs in"
- Stated, not checked by running Lion: `fib-17-lambda-ms` is 3.8. "fib(17) takes 3.8 ms instead of 50 ms"
- Stated, not checked by running Lion: `map-reduce-20000-ms` is 19. "`array/map` and `array/reduce` over 20,000 items about 19 ms instead of 135 ms"
- Stated, not checked by running Lion: `tail-loop-1000000-seconds` is 14.4. "a loop of 1,000,000 tail calls took 14.4 s and 4.4 GB of memory"
- Stated, not checked by running Lion: `tail-loop-1000000-seconds` is 0.5. "a loop of 1,000,000 tail calls takes 0.5 s and 9 MB"
- Stated, not checked by running Lion: `tail-loop-1000000-megabytes` is 4400. "a loop of 1,000,000 tail calls took 14.4 s and 4.4 GB of memory"
- Stated, not checked by running Lion: `tail-loop-1000000-megabytes` is 9. "a loop of 1,000,000 tail calls takes 0.5 s and 9 MB"
- Stated, not checked by running Lion: `core-code-lines-added` is 377. "The core grew by 377 lines of code, 3.2 percent."
- Stated, not checked by running Lion: decided `scope-bindings-store`: `map`. "A scope holds its bindings in a `Map` that compiled code reads and writes right away."
- Stated, not checked by running Lion: decided `deep-calls`: `unwind-to-run-loop`. "A call between Lion functions uses the JavaScript stack, and a call more than 100 calls deep starts again at the bottom of the stack, in Effect's run loop."
- Stated, not checked by running Lion: decided `compiled-code-lifetime`: `kept-by-lambda`. "A lambda's body is compiled the first time the lambda is called and kept with the lambda; nothing else keeps compiled code, and the forms that read or change the logic database evaluate their parts as they run."
- Holds when Lion is run: rule `tail-calls-keep-nothing` holds. "A call in tail position keeps nothing of the call it is in, so a loop of 1,000,000 tail calls takes 0.5 s and 9 MB, and a call that is not in tail position can still nest as deep as memory allows."
- Holds when Lion is run: `tail-call-loop-memory` is `constant`. "A call in tail position keeps nothing of the call it is in, so a loop of 1,000,000 tail calls takes 0.5 s and 9 MB, and a call that is not in tail position can still nest as deep as memory allows."
- Holds when Lion is run: `deep-call-not-in-tail-position` is `works`. "A call in tail position keeps nothing of the call it is in, so a loop of 1,000,000 tail calls takes 0.5 s and 9 MB, and a call that is not in tail position can still nest as deep as memory allows."
- Holds when Lion is run: `evaluate-result` is `effect`. "`evaluate` and `run` still give Effects, and a Lion function that host code calls still returns one."
- Holds when Lion is run: `environment-bindings-read-by-host` is `map`. "Host code that read a scope through `Ref.get(environment.bindingsRef)` reads `environment.bindings`, a `Map`, or calls `lookup`"

<a id="host-entry-point"></a>

## host-entry-point

Now: `run`.

- 2025-12-11 `host-entry-point`: `run`: "`run(program, environment)` decodes the program, evaluates it, and provides the environment." (`98c3cbc`, `evaluate-with-effect.json`)

<a id="repl-surface"></a>

## repl-surface

Now: `graph-editor`.

- 2025-12-19 `repl-surface`: `terminal-repl` over `file-command`: "yield* terminal.display("Lion REPL v0.0.1\n");" (`12e2409`)
- 2025-12-31 `repl-surface`: `web-app` over `terminal`: "fix: implements repl web app" (`c6c1f39`)
- 2026-09-17 `repl-surface`: `graph-editor` over `stream-prototype`, was `web-app`: "The graph editor, Lion Fold Map, replaced the REPL at `/` on September 17, 2026." (`bdc6d89`, `2026-11-03-core-0.2.0.json`, `graph-editor-is-the-repl.json`)

<a id="graph-editor-is-the-repl"></a>

### The REPL is a semantic graph editor over the program's JSON, and the source view and the `/stream` prototype are gone

Recorded 2026-09-17 in `history/notes/graph-editor-is-the-repl.json`.

**Context.** `packages/repl` had held a web REPL since the end of December 2025. In April 2026 a prototype at `/stream` rendered Lion programs evaluated against an environment of React components and changed them with streams of JSON Patch operations. In September 2026 a product brief, `packages/repl/PRODUCT.md`, and 25 tickets in `docs/tickets/graph-editor/` set out a local-first editor for Lion programs that can exceed 1,000 graph nodes.

**Decision.** The graph editor, Lion Fold Map, replaced the REPL at `/` on September 17, 2026. The program's JSON is canonical, and the semantic graph, outline, inspector, and results are derived from it; a graph edit becomes a minimal text edit that keeps the bytes of everything it does not touch. The old REPL route, `/stream`, and the UI-streaming code were removed in the same commit. Two days later the CodeMirror source view was removed too, so a program is edited through the graph, its nodes, and the inspector, and on September 21 every semantic branch and the output dock stayed open instead of folding away.

**Consequences.** The editor keeps programs local, with no account or backend storage: it opens and saves files through the File System Access API, and downloads the file where a browser lacks it. `@lionlang/core` gained a semantic-analysis API, which the editor runs in a worker beside the layout. Exact JSON is still shown where a node unfolds, but there is no longer a text editor for a whole program.

**Alternatives considered.**

- Keep the `/stream` prototype, which rendered React components from Lion source patched by streams of JSON Patch. No documented product surface used it, and the editor's release ticket called for one coherent product with its superseded prototypes removed.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `repl-surface`: `graph-editor`. "The graph editor, Lion Fold Map, replaced the REPL at `/` on September 17, 2026."
- Stated, not checked by running Lion: `ui-stream-simulator` is removed. "The old REPL route, `/stream`, and the UI-streaming code were removed in the same commit."
- Stated, not checked by running Lion: `editor-source-view` is removed. "Two days later the CodeMirror source view was removed too"
- Holds when Lion is run: `editor-source-text-pane` is `absent`. "there is no longer a text editor for a whole program"
- Stated, not checked by running Lion: `graph-branch-expansion` is `always-expanded`. "on September 21 every semantic branch and the output dock stayed open instead of folding away"
- Holds when Lion is run: `editor-program-storage` is `browser-local`. "The editor keeps programs local, with no account or backend storage"
- Stated, not checked by running Lion: `editor-file-system-access` exists. "it opens and saves files through the File System Access API, and downloads the file where a browser lacks it"
- Stated, not checked by running Lion: `semantic-analysis` exists. "`@lionlang/core` gained a semantic-analysis API, which the editor runs in a worker beside the layout"
- Stated, not checked by running Lion: decided `editor-source-pane`: `no-persistent-text-pane`. "Two days later the CodeMirror source view was removed too, so a program is edited through the graph, its nodes, and the inspector"
- Holds when Lion is run: rule `graph-editor-is-the-repl` holds. "The REPL is a semantic graph editor over the program's JSON"
- Holds when Lion is run: rule `editor-source-canonical` holds. "The program's JSON is canonical, and the semantic graph, outline, inspector, and results are derived from it"
- Holds when Lion is run: `editor-untouched-text` is `byte-identical`. "a graph edit becomes a minimal text edit that keeps the bytes of everything it does not touch"
- Holds when Lion is run: `repl-root-route` is `graph-editor`. "The graph editor, Lion Fold Map, replaced the REPL at `/` on September 17, 2026."
- Holds when Lion is run: `graph-editor` exists. "The graph editor, Lion Fold Map, replaced the REPL at `/` on September 17, 2026."
- Stated, not checked by running Lion: `repl-route` is removed. "The old REPL route, `/stream`, and the UI-streaming code were removed in the same commit."
- Holds when Lion is run: `stream-route` is removed. "The old REPL route, `/stream`, and the UI-streaming code were removed in the same commit."

<a id="library-function-arity"></a>

## library-function-arity

Now: `strict`.

- 2025-12-20 `library-function-arity`: `two-arguments` over `variadic`: "Schema.mutable(Schema.Tuple(Schema.Number, Schema.Number))" (`23f58e5`, `98c3cbc`)
- 2025-12-31 `library-function-arity`: `variadic` over `two-arguments`: "Schema.decodeUnknown(Schema.Array(Schema.Number))," (`c6c1f39`)
- 2026-11-13 `library-function-arity`: `strict` over `lenient`, was `variadic`: "Every function of the standard library takes a set number of arguments, and a call with any other number fails" (`2026-11-13-core-0.8.0.json`, `356e74a`, `arity-rule.json`)

<a id="arity-rule"></a>

### A call gives a function as many arguments as it takes, and any other number fails with one form of message

Recorded 2026-11-13 in `history/notes/arity-rule.json`.

**Context.** Library functions dropped arguments they did not take and passed `undefined` for ones left out: `["number/subtract", 10, 3, 1]` was `7`, and `["object/get", {"a": 1}]` was `null`. Relations, schemas, schema builders, `schema/fits?`, `schema/problems`, `schema/assert`, aggregates, and graph algorithms each checked their arguments on their own, with messages in several forms. It was one of three surprises found while writing Lion programs for the research skill.

**Decision.** Every function of the standard library takes a set number of arguments, and a call with any other number fails: `"number/subtract" takes 2 arguments but got 3.` One function, `takes`, carries the rule for library functions, relations, schemas, aggregates, and graph algorithms, and `over` builds a library function from a schema for each argument. `number/add`, `number/multiply`, `number/min`, `number/max`, `string/concat`, and `array/concat` combine one or more arguments from left to right, as their Scheme counterparts do. A lambda still ignores arguments past its parameters, as in JavaScript, so host code can call it as a callback.

**Consequences.** A call with the wrong number of arguments fails where it runs, also where it waits for a logic variable in a rule, a query, or a `find`, and the failure is a `LogicError`. `func/bind` and `func/apply` need the function and its `this`, and a library function handed to host code that passes extra arguments, as `Array.prototype.map` does through `func/callback`, fails, so a lambda is the way to write a callback. `["number/add", 1, 2, 3]` is `6`, where the `3` used to be dropped. The code grew by 62 lines, since the rule and its two helpers cost more than the seven checks and module helpers they replaced. Every new function declares what it takes, with `takes` or `over`, and has a row in the table of `arity.test.ts`.

**Alternatives considered.**

- Drop extra arguments and pass `undefined` for missing ones, as library functions did before 0.8.0. A wrong call gave a wrong answer instead of an error: `["number/subtract", 10, 3, 1]` was `7`, with the `1` dropped.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `library-function-arity`: `strict`. "Every function of the standard library takes a set number of arguments, and a call with any other number fails"
- Holds when Lion is run: `schema-call-wrong-arity` is `error`. "One function, `takes`, carries the rule for library functions, relations, schemas, aggregates, and graph algorithms"
- Holds when Lion is run: `graph-algorithm-wrong-arity` is `error`. "One function, `takes`, carries the rule for library functions, relations, schemas, aggregates, and graph algorithms"
- Stated, not checked by running Lion: `arity-error-kind` is `logic-error`. "the failure is a `LogicError`"
- Stated, not checked by running Lion: `arity-message-form` is `one-form`. "any other number fails with one form of message"
- Holds when Lion is run: `func-bind-missing-this` is `error`. "`func/bind` and `func/apply` need the function and its `this`"
- Holds when Lion is run: `func-apply-missing-this` is `error`. "`func/bind` and `func/apply` need the function and its `this`"
- Replaced by a later word: `host-calls-library-function-extra-arguments` is `error`. "a library function handed to host code that passes extra arguments, as `Array.prototype.map` does through `func/callback`, fails"
- Holds when Lion is run: `combining-functions-several-arguments` is `combine-left-to-right`. "`number/add`, `number/multiply`, `number/min`, `number/max`, `string/concat`, and `array/concat` combine one or more arguments from left to right, as their Scheme counterparts do"
- Holds when Lion is run: `add-more-than-two-arguments` is `sum`. "`["number/add", 1, 2, 3]` is `6`, where the `3` used to be dropped"
- Replaced by a later word: `lambda-extra-arguments` is `ignored`. "A lambda still ignores arguments past its parameters, as in JavaScript, so host code can call it as a callback."
- Stated, not checked by running Lion: decided `arity-checks`: `one-takes-function`. "One function, `takes`, carries the rule for library functions, relations, schemas, aggregates, and graph algorithms"
- Holds when Lion is run: `takes` exists. "One function, `takes`, carries the rule for library functions, relations, schemas, aggregates, and graph algorithms"
- Holds when Lion is run: `over` exists. "`over` builds a library function from a schema for each argument"
- Stated, not checked by running Lion: `core-code-lines-added` is 62. "The code grew by 62 lines"
- Replaced by a later word: decided `lambda-arity`: `extra-arguments-ignored`. "A lambda still ignores arguments past its parameters, as in JavaScript, so host code can call it as a callback."
- Holds when Lion is run: rule `arity-rule` holds. "A call gives a function as many arguments as it takes, and any other number fails with one form of message"
- Stated, not checked by running Lion: rule `new-functions-declare-arity` holds. "Every new function declares what it takes, with `takes` or `over`, and has a row in the table of `arity.test.ts`."
- Holds when Lion is run: `library-function-extra-arguments` is `error`. "Every function of the standard library takes a set number of arguments, and a call with any other number fails: `"number/subtract" takes 2 arguments but got 3.`"
- Holds when Lion is run: `library-function-missing-arguments` is `error`. "Every function of the standard library takes a set number of arguments, and a call with any other number fails"
- Holds when Lion is run: `arity-error-in-waiting-call` is `error`. "A call with the wrong number of arguments fails where it runs, also where it waits for a logic variable in a rule, a query, or a `find`"
- Holds when Lion is run: `relation-call-wrong-arity` is `error`. "One function, `takes`, carries the rule for library functions, relations, schemas, aggregates, and graph algorithms"

<a id="evaluate-result-type"></a>

## evaluate-result-type

Now: `unknown`.

- 2025-12-26 `evaluate-result-type`: `unknown` over `lion-value-type`: "introduces temporary solution to typing (via unknown)" (`599cff2`)

<a id="test-runner"></a>

## test-runner

Now: `vitest`.

- 2025-12-26 `test-runner`: `vitest`: "The README says what Lion does where the research model found it said otherwise. A `cond` condition counts as false when it is `false`, `null`, `0`, or `""`, as the reference's truthiness rule already said, where the README said every string counts as true. A question in plain code is asked as soon as something needs its value, and a program or `begin` whose value is a goal gives the goal as written, so `["exists", ["?y"], ["=", "?y", 1]]` is `true` as a value, as in `["value/identity", …]`, and not as a program; the reference says the same. The empty array `[]` evaluates to itself. The editor section no longer describes the outline, inspector, and source views it lost, its command is `turbo dev --filter=@lionlang/repl`, and the link to the agent's program no longer points into a local folder. AGENTS.md says `bun run test`, and `packages/examples/CLAUDE.md` says the tests use Vitest, as AGENTS.md does." (`599cff2`, `research-model.json`)

<a id="evaluator-structure"></a>

## evaluator-structure

Now: `unit-per-form`.

- 2025-12-28 `evaluator-structure`: `unit-per-form` over `single-evaluate-module`: "breaks every form case out into its own testable unit" (`4d797ef`)

<a id="special-form-dispatch"></a>

## special-form-dispatch

Now: `form-schemas`.

- 2025-12-29 `special-form-dispatch`: `form-schemas` over `head-name-match`: "export const EvalFormSchema = Schema.Tuple(Schema.Literal("eval"), LionExpressionSchema);" (`a77ea71`)

<a id="object-get-missing-key"></a>

## object-get-missing-key

Now: `fails-unless-given-a-value`.

- 2025-12-31 `object-get-missing-key`: `error` over `undefined`: "Effect.flatMap(Option.getOrElse(() => Effect.fail(new Error("Key not found"))))" (`c6c1f39`)
- 2026-03-31 `object-get-missing-key`: `undefined` over `error`: "should return undefined for missing keys" (`c11efe8`)
- 2026-11-11 `object-get-missing-key`: `null` over `undefined`: "An answer that means nothing is here is `null`, such as a missing key from `object/get` or the first item of an empty list." (`values-are-json.json`)
- 2026-11-20 `object-get-missing-key`: `fails-unless-given-a-value` over `null`, was `undefined`: "It gives the value under a key the record has, `null` among them, and, for a key it does not have, the value given, or fails with `KeyNotFoundError`, as `object/get-path` does." (`object-get-tells-missing-keys.json`)

<a id="object-get-tells-missing-keys"></a>

### object/get fails on a key a record does not have, unless it is given the value to use instead

Recorded 2026-11-20 in `history/notes/object-get-tells-missing-keys.json`.

**Context.** `["object/get", record, key]` gave `null` both for a key the record does not have and for a key that holds `null`, while patterns, `schema/optional`, and Lion's own `object/get-path` tell the two apart: `object/get-path` fails with `KeyNotFoundError` on a key that is not there. It also read keys a record does not hold itself, from JavaScript's prototype: `["object/get", {}, "toString"]` gave a function. The Clef run (`research/runs/clef/`) found the first, and the user decided on 2026-11-20 to fix every surprise it found.

**Decision.** `object/get` takes a record, a key, and maybe a value to give when the record does not have the key, as Racket's `hash-ref` takes a failure result. It gives the value under a key the record has, `null` among them, and, for a key it does not have, the value given, or fails with `KeyNotFoundError`, as `object/get-path` does. Only a record's own keys count. `["object/has?", record, key]` says whether the record has the key, as Racket's `hash-has-key?` does. The solver reads both on records whose shape it knows.

**Consequences.** A program that read a missing key as `null` fails until it gives the value to use, `["object/get", record, key, null]`, or asks `object/has?`. The proof pattern of the how-to that proves commands asks `["object/has?", "c", "deposit"]` where it asked `["value/number?", ["object/get", "c", "deposit"]]`. `object/get` and `object/get-path` follow one rule.

**Alternatives considered.**

- Keep `null` for a missing key, and add a value to give instead. A program that forgets the value still cannot tell a missing key from one that holds null, and `object/get` and `object/get-path` would keep two rules.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `object-get-missing-key`: `fails-unless-given-a-value`. "It gives the value under a key the record has, `null` among them, and, for a key it does not have, the value given, or fails with `KeyNotFoundError`, as `object/get-path` does."
- Holds when Lion is run: `object-get-missing-key` is `error`. "It gives the value under a key the record has, `null` among them, and, for a key it does not have, the value given, or fails with `KeyNotFoundError`, as `object/get-path` does."
- Holds when Lion is run: `object-get-inherited-key` is `error`. "Only a record's own keys count."
- Stated, not checked by running Lion: `object/has?` exists. "`["object/has?", record, key]` says whether the record has the key, as Racket's `hash-has-key?` does."
- Holds when Lion is run: rule `values-are-json` holds. "It gives the value under a key the record has, `null` among them, and, for a key it does not have, the value given, or fails with `KeyNotFoundError`, as `object/get-path` does."

<a id="values-are-json"></a>

### Lion's values are JSON, so the standard library never gives `undefined`, `NaN`, or `Infinity`

Recorded 2026-11-11 in `history/notes/values-are-json.json`.

**Context.** Lion runs on JavaScript, but its values are JSON, and the two disagree in a few places. The standard library followed JavaScript in some of them: division by zero gave `Infinity`, `object/get` gave `undefined` for a missing key, `array/head` crashed on an empty list, and `value/object?` was true for lists. Such values cannot be printed as JSON, stored as a fact, or saved in a snapshot, and facts and rule results already refused numbers that are not finite.

**Decision.** Where JavaScript and JSON disagree, Lion follows JSON, everywhere the case comes up. Arithmetic whose result is not a finite number, such as division by zero or an overflow, fails with the new `ArithmeticError`; this covers `number/add`, `number/subtract`, `number/multiply`, and `number/divide`, and `aggregate/sum` and `aggregate/mean` on a list. An answer that means nothing is here is `null`, such as a missing key from `object/get` or the first item of an empty list. `value/object?` is true for records and not for lists. Query answers and the rows rules derive must be JSON data, and `["=", 0, -0]` is `true`, since JSON writes both as `0`.

**Consequences.** A Lion value can always be printed, stored as a fact, and saved, and a number that is not finite fails at the function that made it instead of where it is used later. Programs that relied on `Infinity`, `undefined`, or `value/object?` of a list behave differently. A query whose answer binds a variable to a function, which used to leave the variable out, now fails and shows the answer.

**Alternatives considered.**

- Return what JavaScript returns, such as `Infinity`, `NaN`, and `undefined`. JSON cannot hold them, so such a value cannot be printed, stored as a fact, or saved in a snapshot.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `javascript-json-disagreement`: `follow-json`. "Where JavaScript and JSON disagree, Lion follows JSON, everywhere the case comes up."
- Replaced by a later word: `array-head-empty-list` is `null`. "An answer that means nothing is here is `null`, such as a missing key from `object/get` or the first item of an empty list."
- Holds when Lion is run: `value-object-list` is `false`. "`value/object?` is true for records and not for lists."
- Holds when Lion is run: `query-answer-non-json` is `error`. "Query answers and the rows rules derive must be JSON data"
- Holds when Lion is run: `derived-row-non-json` is `error`. "Query answers and the rows rules derive must be JSON data"
- Holds when Lion is run: `zero-equals-negative-zero` is `true`. "`["=", 0, -0]` is `true`, since JSON writes both as `0`"
- Holds when Lion is run: `non-finite-number-failure-point` is `function-that-made-it`. "a number that is not finite fails at the function that made it instead of where it is used later"
- Holds when Lion is run: `division-by-zero` is `error`. "Programs that relied on `Infinity`, `undefined`, or `value/object?` of a list behave differently."
- Replaced by a later word: `object-get-missing-key` is `null`. "Programs that relied on `Infinity`, `undefined`, or `value/object?` of a list behave differently."
- Holds when Lion is run: `value-object-list` is `false`. "Programs that relied on `Infinity`, `undefined`, or `value/object?` of a list behave differently."
- Holds when Lion is run: `query-answer-variable-bound-to-function` is `error`. "A query whose answer binds a variable to a function, which used to leave the variable out, now fails and shows the answer."
- Stated, not checked by running Lion: decided `non-finite-arithmetic`: `arithmetic-error`. "Arithmetic whose result is not a finite number, such as division by zero or an overflow, fails with the new `ArithmeticError`"
- Replaced by a later word: decided `object-get-missing-key`: `null`. "An answer that means nothing is here is `null`, such as a missing key from `object/get` or the first item of an empty list."
- Holds when Lion is run: rule `values-are-json` holds. "Lion's values are JSON, so the standard library never gives `undefined`, `NaN`, or `Infinity`"
- Holds when Lion is run: `division-by-zero` is `error`. "Where JavaScript and JSON disagree, Lion follows JSON, everywhere the case comes up. Arithmetic whose result is not a finite number, such as division by zero or an overflow, fails with the new `ArithmeticError`"
- Replaced by a later word: `number-overflow` is `error`. "Where JavaScript and JSON disagree, Lion follows JSON, everywhere the case comes up. Arithmetic whose result is not a finite number, such as division by zero or an overflow, fails with the new `ArithmeticError`"
- Holds when Lion is run: `ArithmeticError` exists. "fails with the new `ArithmeticError`"
- Replaced by a later word: `aggregate-sum-non-finite` is `error`. "this covers `number/add`, `number/subtract`, `number/multiply`, and `number/divide`, and `aggregate/sum` and `aggregate/mean` on a list"
- Replaced by a later word: `object-get-missing-key` is `null`. "An answer that means nothing is here is `null`, such as a missing key from `object/get` or the first item of an empty list."

<a id="test-location"></a>

## test-location

Now: `tests-folder`.

- 2026-01-01 `test-location`: `tests-folder` over `colocated`: "moved tests into dedicated folders" (`76f3fd4`)

<a id="evaluation-runtime"></a>

## evaluation-runtime

Now: `run-to-completion`.

- 2026-03-20 `evaluation-runtime`: `resumable-oplog`: "Implement a function evaluate() which takes in an oplog (Operation Log)." (`0529eec`)
- 2026-03-27 `evaluation-runtime`: `run-to-completion` over `resumable-oplog`, was `resumable-oplog`: "Evaluation runs to its end in one pass, and does not pause at host calls to resume from a log" (`2ebcfac`, `00f403c`, `no-resumable-evaluation.json`)

<a id="no-resumable-evaluation"></a>

### Evaluation runs to its end in one pass, and does not pause at host calls to resume from a log

Recorded 2026-03-27 in `history/notes/no-resumable-evaluation.json`.

**Context.** In March 2026 a spec, `packages/core/specs/resumable-evaluation.md`, asked for resumable evaluation, and the evaluator was built to it. Evaluation took an operation log. A call to an effectful function, which meant any function outside the standard library, was looked up in the log: with no entry, evaluation added an `operation_started` entry and stopped with `ContinuationNeededError`; with a matching `operation_completed` entry, it used the stored result and did not call the function. To continue, the host passed back a log with the completed entry, and the program was evaluated again from the start, every pure expression again and every effectful one from the log.

**Decision.** Resumability was removed on March 27, 2026. The operation log, its service and schemas, and the errors `ContinuationNeededError` and `OplogMismatchError` were deleted, and a call to a host function calls it. The spec was deleted the same day.

**Consequences.** An evaluation needs only its environment: the evaluator's type lost the log service and the two errors, and tests no longer provide an empty log. A host function is called once, when evaluation reaches it, and its result is not recorded anywhere. Lion has no way to stop a program at a host call and continue it later.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `evaluation-runtime`: `run-to-completion`. "Evaluation runs to its end in one pass, and does not pause at host calls to resume from a log"
- Holds when Lion is run: `host-function-call-count` is `once`. "A host function is called once, when evaluation reaches it, and its result is not recorded anywhere"
- Holds when Lion is run: `host-function-result-recorded` is `never`. "A host function is called once, when evaluation reaches it, and its result is not recorded anywhere"
- Stated, not checked by running Lion: `host-call-pause-and-resume` is `unsupported`. "Lion has no way to stop a program at a host call and continue it later"
- Holds when Lion is run: rule `no-resumable-evaluation` holds. "a call to a host function calls it"
- Holds when Lion is run: `host-function-call-without-oplog-entry` is `called`. "a call to a host function calls it"
- Stated, not checked by running Lion: rule `resumable-evaluation` is withdrawn. "Resumability was removed on March 27, 2026"
- Stated, not checked by running Lion: `resumable-evaluation` is removed. "Resumability was removed on March 27, 2026"
- Holds when Lion is run: `ContinuationNeededError` is removed. "The operation log, its service and schemas, and the errors `ContinuationNeededError` and `OplogMismatchError` were deleted"
- Holds when Lion is run: `OplogMismatchError` is removed. "The operation log, its service and schemas, and the errors `ContinuationNeededError` and `OplogMismatchError` were deleted"
- Stated, not checked by running Lion: rule `one-completion-per-operation` is withdrawn. "The operation log, its service and schemas, and the errors `ContinuationNeededError` and `OplogMismatchError` were deleted"
- Stated, not checked by running Lion: `resumable-evaluation-spec` is removed. "The spec was deleted the same day"

<a id="host-operation-effectfulness"></a>

## host-operation-effectfulness

Now: `effectful-by-default`.

- 2026-03-20 `host-operation-effectfulness`: `effectful-by-default`: "All operations passed into the environment are considered effectful by default." (`0529eec`)

<a id="library-function-names"></a>

## library-function-names

Now: `module-slash-name`.

- 2026-03-20 `library-function-names`: `module-slash-name` over `bare-names`: "Library functions are named `module/name`, with modules named for the kind of value they work on, such as `number/add`" (`6025a41`, `library-names-module-slash-name.json`)

<a id="library-names-module-slash-name"></a>

### Library functions are named `module/name`, with modules named for the kind of value they work on, such as `number/add`

Recorded 2026-03-20 in `history/notes/library-names-module-slash-name.json`.

**Context.** The first standard library, in December 2025, was a flat set of names in the test environment: `+`, `<`, `not`, `if`, `list`, `first`, `get`. The functions were then grouped into modules in their own files, `math`, `logic`, `list`, `object`, and `func`, but each module was spread into the environment under its bare names.

**Decision.** In March 2026 the standard library became one environment in which each function's name is its module's name, a slash, and its own name: `math/+`, `logic/not`, `list/head`. On April 2, 2026, the modules were renamed for the kind of value they work on, and their functions were named in words: `number/add` replaced `math/+`, `boolean/not` replaced `logic/not`, `array/make` replaced `list/list`, and new `string` and `value` modules joined `object`, `func`, and `console`. `logic/if` was not carried over; the `cond` form, added the day before, chooses between branches.

**Consequences.** A name says which module a function comes from, and every module added later follows the same form: `aggregate`, `graph`, and `schema` sit beside the first eight. The rename changed every program written against the old names, `packages/agent/src/agent.json` among them, before the first release, so `@lionlang/core` 0.1.0 shipped with the names Lion still uses. A program that wants shorter names binds them itself, as the agent does with `["define", "[]", "array/make"]`.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `library-function-names`: `module-slash-name`. "Library functions are named `module/name`, with modules named for the kind of value they work on, such as `number/add`"
- Holds when Lion is run: `string` exists. "new `string` and `value` modules joined `object`, `func`, and `console`"
- Holds when Lion is run: `value` exists. "new `string` and `value` modules joined `object`, `func`, and `console`"
- Holds when Lion is run: `logic/if` is removed. "`logic/if` was not carried over; the `cond` form, added the day before, chooses between branches"
- Holds when Lion is run: `aggregate` exists. "`aggregate`, `graph`, and `schema` sit beside the first eight"
- Holds when Lion is run: `graph` exists. "`aggregate`, `graph`, and `schema` sit beside the first eight"
- Holds when Lion is run: `schema-module` exists. "`aggregate`, `graph`, and `schema` sit beside the first eight"
- Holds when Lion is run: `library-function-bound-to-short-name` is `allowed`. "A program that wants shorter names binds them itself, as the agent does with `["define", "[]", "array/make"]`"
- Stated, not checked by running Lion: rule `library-names-module-slash-name` holds. "Library functions are named `module/name`, with modules named for the kind of value they work on, such as `number/add`"
- Stated, not checked by running Lion: decided `library-module-organization`: `value-kind-modules`. "On April 2, 2026, the modules were renamed for the kind of value they work on, and their functions were named in words"
- Holds when Lion is run: `math/+` is removed. "`number/add` replaced `math/+`, `boolean/not` replaced `logic/not`, `array/make` replaced `list/list`"
- Holds when Lion is run: `logic/not` is removed. "`number/add` replaced `math/+`, `boolean/not` replaced `logic/not`, `array/make` replaced `list/list`"
- Replaced by a later word: `list/list` is removed. "`number/add` replaced `math/+`, `boolean/not` replaced `logic/not`, `array/make` replaced `list/list`"
- Holds when Lion is run: `number/add` exists. "`number/add` replaced `math/+`, `boolean/not` replaced `logic/not`, `array/make` replaced `list/list`"
- Holds when Lion is run: `boolean/not` exists. "`number/add` replaced `math/+`, `boolean/not` replaced `logic/not`, `array/make` replaced `list/list`"
- Holds when Lion is run: `array/make` exists. "`number/add` replaced `math/+`, `boolean/not` replaced `logic/not`, `array/make` replaced `list/list`"

<a id="library-module-organization"></a>

## library-module-organization

Now: `value-kind-modules`.

- 2026-03-20 `library-module-organization`: `value-kind-modules` over `math-logic-list-modules`: "On April 2, 2026, the modules were renamed for the kind of value they work on, and their functions were named in words" (`df689c0`, `library-names-module-slash-name.json`, `32b3996`)

<a id="lint-format-tool"></a>

## lint-format-tool

Now: `ultracite`.

- 2026-03-20 `lint-format-tool`: `ultracite` over `per-package-biome`: "the repository adopted Ultracite, a preset of Biome lint and format rules, as `bun run check` and `bun run fix`" (`0529eec`, `quality-gates.json`)

<a id="quality-gates"></a>

### Every commit runs the tests and the formatter, and CI checks every pull request and push to `main`

Recorded 2026-03-20 in `history/notes/quality-gates.json`.

**Context.** Until March 2026 only the REPL package had a formatter configuration, and nothing ran the tests or a formatter before a commit or after a push.

**Decision.** In March 2026 the repository adopted Ultracite, a preset of Biome lint and format rules, as `bun run check` and `bun run fix`, and a Husky pre-commit hook that runs the tests and then formats the staged files and stages them again. In September 2026 the hook moved from `bun test` to `bun run test`, which runs every workspace's tests through Turbo after the builds they depend on, `bun run typecheck` was added, and a GitHub Actions workflow on every pull request and every push to `main` installs with the frozen lockfile and runs `check`, `typecheck`, `test`, and `build`.

**Consequences.** A commit whose tests fail is refused unless the hook is skipped, and every commit's files are formatted by the same rules. A pull request shows whether it lints, typechecks, passes its tests, and builds before it is merged. Later checks join the same workflow, such as the check of the site's asset versions, and `AGENTS.md` tells agents to run `bun run check`, the tests, and the build before committing.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `quality-gates`: `pre-commit-hook-and-ci`. "Every commit runs the tests and the formatter, and CI checks every pull request and push to `main`"
- Holds when Lion is run: `ci-workflow` exists. "a GitHub Actions workflow on every pull request and every push to `main` installs with the frozen lockfile and runs `check`, `typecheck`, `test`, and `build`"
- Holds when Lion is run: `ci-pull-request` is `checked`. "a GitHub Actions workflow on every pull request and every push to `main` installs with the frozen lockfile and runs `check`, `typecheck`, `test`, and `build`"
- Holds when Lion is run: `ci-push-main` is `checked`. "a GitHub Actions workflow on every pull request and every push to `main` installs with the frozen lockfile and runs `check`, `typecheck`, `test`, and `build`"
- Holds when Lion is run: `ci-format-and-lint` is `runs`. "a GitHub Actions workflow on every pull request and every push to `main` installs with the frozen lockfile and runs `check`, `typecheck`, `test`, and `build`"
- Holds when Lion is run: `ci-typecheck` is `runs`. "a GitHub Actions workflow on every pull request and every push to `main` installs with the frozen lockfile and runs `check`, `typecheck`, `test`, and `build`"
- Holds when Lion is run: `ci-tests` is `runs`. "a GitHub Actions workflow on every pull request and every push to `main` installs with the frozen lockfile and runs `check`, `typecheck`, `test`, and `build`"
- Holds when Lion is run: `ci-build` is `runs`. "a GitHub Actions workflow on every pull request and every push to `main` installs with the frozen lockfile and runs `check`, `typecheck`, `test`, and `build`"
- Holds when Lion is run: `ci-install-lockfile` is `frozen`. "a GitHub Actions workflow on every pull request and every push to `main` installs with the frozen lockfile and runs `check`, `typecheck`, `test`, and `build`"
- Stated, not checked by running Lion: `commit-with-failing-tests` is `refused`. "A commit whose tests fail is refused unless the hook is skipped"
- Holds when Lion is run: rule `ci-checks-site-asset-versions` holds. "Later checks join the same workflow, such as the check of the site's asset versions"
- Holds when Lion is run: rule `quality-gates` holds. "Every commit runs the tests and the formatter, and CI checks every pull request and push to `main`"
- Stated, not checked by running Lion: rule `check-test-build-before-commit` holds. "`AGENTS.md` tells agents to run `bun run check`, the tests, and the build before committing"
- Stated, not checked by running Lion: decided `lint-format-tool`: `ultracite`. "the repository adopted Ultracite, a preset of Biome lint and format rules, as `bun run check` and `bun run fix`"
- Holds when Lion is run: `ultracite` exists. "the repository adopted Ultracite, a preset of Biome lint and format rules, as `bun run check` and `bun run fix`"
- Holds when Lion is run: `husky-pre-commit` exists. "a Husky pre-commit hook that runs the tests and then formats the staged files and stages them again"
- Holds when Lion is run: `pre-commit-hook` is `runs-tests`. "a Husky pre-commit hook that runs the tests and then formats the staged files and stages them again"
- Holds when Lion is run: `pre-commit-hook-staged-files` is `formatted`. "a Husky pre-commit hook that runs the tests and then formats the staged files and stages them again"
- Stated, not checked by running Lion: decided `test-command`: `bun-run-test`. "the hook moved from `bun test` to `bun run test`"
- Holds when Lion is run: `bun-run-typecheck` exists. "`bun run typecheck` was added"

<a id="package-manager"></a>

## package-manager

Now: `bun`.

- 2026-03-20 `package-manager`: `bun`: ""packageManager": "bun@1.3.11"" (`0529eec`)

<a id="quality-gates"></a>

## quality-gates

Now: `pre-commit-hook-and-ci`.

- 2026-03-20 `quality-gates`: `pre-commit-hook-and-ci` over `unchecked`: "Every commit runs the tests and the formatter, and CI checks every pull request and push to `main`" (`quality-gates.json`)

<a id="test-command"></a>

## test-command

Now: `bun-run-test`.

- 2026-03-20 `test-command`: `bun-run-test`: "The README says what Lion does where the research model found it said otherwise. A `cond` condition counts as false when it is `false`, `null`, `0`, or `""`, as the reference's truthiness rule already said, where the README said every string counts as true. A question in plain code is asked as soon as something needs its value, and a program or `begin` whose value is a goal gives the goal as written, so `["exists", ["?y"], ["=", "?y", 1]]` is `true` as a value, as in `["value/identity", …]`, and not as a program; the reference says the same. The empty array `[]` evaluates to itself. The editor section no longer describes the outline, inspector, and source views it lost, its command is `turbo dev --filter=@lionlang/repl`, and the link to the agent's program no longer points into a local folder. AGENTS.md says `bun run test`, and `packages/examples/CLAUDE.md` says the tests use Vitest, as AGENTS.md does." (`b60f4a1`, `quality-gates.json`, `research-model.json`, `AGENTS.md`)

<a id="evaluation-pause-signal"></a>

## evaluation-pause-signal

Now: `error`.

- 2026-03-26 `evaluation-pause-signal`: `error` over `result-value`: "export class EvaluationPaused extends Schema.TaggedClass<EvaluationPaused>(" (`6025a41`)

<a id="test-style"></a>

## test-style

Now: `property-based`.

- 2026-03-26 `test-style`: `property-based` over `example-based`: "Lion's tests are property-based, checked against a model, a round trip, or an equivalence" (`b1e3f0e`, `47ea840`, `property-based-tests.json`)

<a id="property-based-tests"></a>

### Lion's tests are property-based, checked against a model, a round trip, or an equivalence

Recorded 2026-11-11 in `history/notes/property-based-tests.json`.

**Context.** Most of Lion's tests, and every test of the logic layer, used fixed example inputs, and the testing guide in AGENTS.md showed tests of the form `it("should perform operation")`. The logic layer's guarantees are claims about every program: goal-directed and full evaluation give the same answers, a snapshot rebuilds its database, and an invariant holds after every change. A bug in goal-directed queries was found only by comparing the two evaluations on 2,000 generated programs.

**Decision.** New behavior gets property-based tests, not tests with fixed example inputs. A property uses `it.prop` or `it.effect.prop` from `@effect/vitest` with Schemas or generators from `effect/Arbitrary`, and checks behavior against something independent of the code under test: a simpler model, a round trip such as save, load, and save again, or an equivalence such as two ways of computing the same answer. A domain's generators live in a module next to its tests, as `packages/core/src/logic/tests/programs.ts` does for logic programs, and each property must be shown to fail when the code it covers is broken. AGENTS.md and the new CLAUDE.md say so.

**Consequences.** Invariants are tested against a model that makes the same change without invariants and then asks each invariant as a query assertion. The fixes that made the standard library follow JSON each have a property written first and confirmed to fail. The waiting rule came with 35 properties that compare each case with plain evaluation with the value in place of the variable, and the asking rule with 17 that compare each use of a question with a model computed from the facts. A property that restates the implementation proves little, so each one states what users expect in terms of something else.

**Alternatives considered.**

- Example-based unit tests with fixed inputs, as AGENTS.md showed before. A fixed input checks one case. A property is checked against many generated inputs, 100 by default, and the runner shrinks a failing input to a small counterexample.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `test-style`: `property-based`. "Lion's tests are property-based, checked against a model, a round trip, or an equivalence"
- Holds when Lion is run: rule `snapshots-are-programs` holds. "a snapshot rebuilds its database"
- Stated, not checked by running Lion: `property-default-runs` is 100. "A property is checked against many generated inputs, 100 by default"
- Holds when Lion is run: rule `property-based-tests` holds. "New behavior gets property-based tests, not tests with fixed example inputs"
- Stated, not checked by running Lion: rule `example-based-tests` is withdrawn. "Example-based unit tests with fixed inputs, as AGENTS.md showed before"
- Holds when Lion is run: rule `effect-vitest-properties` holds. "A property uses `it.prop` or `it.effect.prop` from `@effect/vitest` with Schemas or generators from `effect/Arbitrary`"
- Stated, not checked by running Lion: rule `test-against-independent-model` holds. "checks behavior against something independent of the code under test: a simpler model, a round trip such as save, load, and save again, or an equivalence such as two ways of computing the same answer"
- Stated, not checked by running Lion: rule `shared-generators` holds. "A domain's generators live in a module next to its tests"
- Stated, not checked by running Lion: rule `properties-can-fail` holds. "each property must be shown to fail when the code it covers is broken"
- Stated, not checked by running Lion: rule `bugs-become-properties` holds. "The fixes that made the standard library follow JSON each have a property written first and confirmed to fail"
- Holds when Lion is run: rule `goal-directed-magic-sets` holds. "goal-directed and full evaluation give the same answers"

<a id="effect-code-style"></a>

## effect-code-style

Now: `pipe`.

- 2026-03-27 `effect-code-style`: `pipe` over `effect-gen`: "more functionalization of environment.ts" (`d4226c6`, `b2ea83c`, `35446bc`, `861278b`)

<a id="core-package-visibility"></a>

## core-package-visibility

Now: `public`.

- 2026-03-27 `core-package-visibility`: `public` over `private`: ""license": "MIT"," (`00f403c`)

<a id="agent-program-format"></a>

## agent-program-format

Now: `json-file`.

- 2026-03-29 `agent-program-format`: `json-file` over `inline-typescript`: "Two days later it moved into its own file, `packages/agent/src/agent.json`" (`ca00e8e`, `agent-as-lion-program.json`)

<a id="agent-as-lion-program"></a>

### The coding agent in `packages/agent` is a Lion program, `agent.json`, run by a small host file

Recorded 2026-03-29 in `history/notes/agent-as-lion-program.json`.

**Context.** On March 29, 2026, a proof of concept for a coding agent began in `packages/agent`: a terminal interface built with OpenTUI, written as a Lion program inside a TypeScript file and evaluated with `run`. Lion did not yet have `define` or `lambda`, and its standard library was a few modules of functions.

**Decision.** The agent is a Lion program. Two days later it moved into its own file, `packages/agent/src/agent.json`, and `src/index.ts` became a host that binds what the program uses, the OpenTUI library, the AI SDK, Zod, `fs`, a renderer, and a model, into the environment and runs it. The interface, the message handling, the calls to the model, and the tools to read files, list directories, and edit files are Lion code. When the program needed something Lion lacked, the same commit added it to Lion: `lambda` and `object/new` came with the message box, `func/callback` and the `console` module with the input handler, and more `object` functions with the read-file tool.

**Consequences.** Lion's features met a real host from then on: `define`, `lambda`, host interop, the module renames, and record patterns in `match` each changed the agent in the commit that made them, and the README lists the agent as a real-world Lion program. The program names its own shorthands with `define`, such as `["define", "()", "object/call-method"]` and `["define", "[]", "array/make"]`, rather than the language growing syntax for them. On April 5, 2026, the agent could edit files, and its commit calls that dogfooding.

**What it asserts, checked.**

- Stated, not checked by running Lion: rule `agent-as-lion-program` holds. "The coding agent in `packages/agent` is a Lion program, `agent.json`, run by a small host file"
- Holds when Lion is run: `func/callback` exists. "`func/callback` and the `console` module with the input handler"
- Holds when Lion is run: `console` exists. "`func/callback` and the `console` module with the input handler"
- Stated, not checked by running Lion: `agent-dogfooding` exists. "On April 5, 2026, the agent could edit files, and its commit calls that dogfooding."
- Stated, not checked by running Lion: decided `agent-program-format`: `json-file`. "Two days later it moved into its own file, `packages/agent/src/agent.json`"
- Stated, not checked by running Lion: decided `agent-shorthand-syntax`: `define-in-program`. "The program names its own shorthands with `define`, such as `["define", "()", "object/call-method"]` and `["define", "[]", "array/make"]`, rather than the language growing syntax for them"
- Holds when Lion is run: `agent-json` exists. "Two days later it moved into its own file, `packages/agent/src/agent.json`"
- Holds when Lion is run: `read-file` exists. "the tools to read files, list directories, and edit files are Lion code"
- Holds when Lion is run: `read-directory` exists. "the tools to read files, list directories, and edit files are Lion code"
- Holds when Lion is run: `edit-file` exists. "the tools to read files, list directories, and edit files are Lion code"
- Holds when Lion is run: `lambda` exists. "`lambda` and `object/new` came with the message box"
- Holds when Lion is run: `object/new` exists. "`lambda` and `object/new` came with the message box"

<a id="agent-shorthand-syntax"></a>

## agent-shorthand-syntax

Now: `define-in-program`.

- 2026-03-29 `agent-shorthand-syntax`: `define-in-program` over `language-syntax`: "The program names its own shorthands with `define`, such as `["define", "()", "object/call-method"]` and `["define", "[]", "array/make"]`, rather than the language growing syntax for them" (`agent-as-lion-program.json`)

<a id="bind-function-name"></a>

## bind-function-name

Now: `func/bind`.

- 2026-03-30 `bind-function-name`: `func/bind` over `func/js-bind`: "updates func/js-bind to func/bind" (`b673d05`)

<a id="special-form-prefix"></a>

## special-form-prefix

Now: `plain`.

- 2026-03-30 `special-form-prefix`: `slash` over `plain`: "Every special form took a leading slash" (`b673d05`, `special-forms-slash-prefix.json`)
- 2026-03-31 `special-form-prefix`: `plain` over `slash`, was `slash`: "Special forms went back to plain names" (`c6c3859`, `special-forms-plain-names.json`)

<a id="special-forms-plain-names"></a>

### Special forms keep plain names, such as `"define"`, with no prefix

Recorded 2026-03-31 in `history/notes/special-forms-plain-names.json`.

**Context.** On March 30, 2026, special forms took a leading slash, as in `["/define", "x", 1]`. The next day, while the tests were being fixed after list auto-quoting was removed, that spelling was reconsidered.

**Decision.** Special forms went back to plain names: `quote`, `eval`, `begin`, `define`, and `lambda`, and every form added since, such as `cond` and `match`, has a plain name too. A form is the array whose first element is its name, and `define` and `lambda` refuse a form's name as a name to bind.

**Consequences.** The forms read as their counterparts in Scheme and Racket do, and a slash is left to library names such as `number/add`. The tests written in the slash spelling were rewritten, and `@lionlang/core` 0.1.0 shipped with plain names.

**Alternatives considered.**

- Keep the leading slash, as in `"/define"`. The commit that reverted it says only that its author was not feeling it.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `special-form-prefix`: `plain`. "Special forms went back to plain names"
- Holds when Lion is run: rule `special-forms-plain-names` holds. "Special forms keep plain names, such as `"define"`, with no prefix"
- Stated, not checked by running Lion: rule `special-forms-slash-prefix` is withdrawn. "Special forms went back to plain names"
- Holds when Lion is run: `special-form-without-slash` is `special-form`. "Special forms went back to plain names: `quote`, `eval`, `begin`, `define`, and `lambda`, and every form added since, such as `cond` and `match`, has a plain name too."
- Holds when Lion is run: `special-form-without-slash` is `special-form`. "The forms read as their counterparts in Scheme and Racket do"
- Replaced by a later word: `define-special-form-name` is `rejected`. "`define` and `lambda` refuse a form's name as a name to bind"
- Replaced by a later word: `lambda-special-form-name-parameter` is `rejected`. "`define` and `lambda` refuse a form's name as a name to bind"
- Stated, not checked by running Lion: rule `library-names-module-slash-name` holds. "a slash is left to library names such as `number/add`"

<a id="special-forms-slash-prefix"></a>

### Special forms are written with a leading slash, such as `"/define"`

Recorded 2026-03-30 in `history/notes/special-forms-slash-prefix.json`.

**Context.** Special forms and names share one space of strings: `["define", "x", 1]` is a form because its first element is the string `"define"`, and `define` refused to bind the names `begin`, `define`, `eval`, and `quote`. Library functions already had names of the form `module/name`, such as `math/+`. On March 30, 2026, the commit that added `lambda` also changed how forms are spelled.

**Decision.** Every special form took a leading slash: `"/quote"`, `"/eval"`, `"/begin"`, `"/define"`, and the new `"/lambda"`. The names that `define` and `lambda` refused to bind became `/begin`, `/define`, `/eval`, and `/quote`.

**Consequences.** Every program and test that used a special form changed its spelling, the agent's program in `packages/agent/src/index.ts` among them, as in `["/define", "message-box", ...]`. The prefix lasted one day, and no release used it.

**What it asserts, checked.**

- Replaced by a later word: decided `special-form-prefix`: `slash`. "Every special form took a leading slash"
- Stated, not checked by running Lion: rule `special-forms-slash-prefix` is withdrawn. "The prefix lasted one day, and no release used it."
- Holds when Lion is run: `lambda` exists. "and the new `"/lambda"`"
- Replaced by a later word: `define-special-form-name` is `rejected`. "`define` refused to bind the names `begin`, `define`, `eval`, and `quote`"
- Stated, not checked by running Lion: rule `library-names-module-slash-name` holds. "Library functions already had names of the form `module/name`"

<a id="property-access-function"></a>

## property-access-function

Now: `object/get`.

- 2026-03-31 `property-access-function`: `object/get` over `object/access`: "access: flow(" (`c11efe8`)

<a id="array-without-function-head"></a>

## array-without-function-head

Now: `error`.

- 2026-03-31 `array-without-function-head`: `error` over `list-of-evaluated-elements`: "an array whose first value is not a function fails with `InvalidFunctionCallError`" (`1d1dacf`, `arrays-are-never-data.json`)

<a id="arrays-are-never-data"></a>

### An array is always a special form or a call, never a list that evaluates to itself

Recorded 2026-03-31 in `history/notes/arrays-are-never-data.json`.

**Context.** Until March 31, 2026, an array that was not a special form and whose first value was not a function evaluated to the array of its evaluated elements, so `[1, ["math/+", 2, 3], true]` gave `[1, 5, true]`. The same rule applied to a call of a name bound to nothing: `["math/sum", 1, 2]` gave back `["math/sum", 1, 2]` instead of failing.

**Decision.** The auto-quoting of lists was removed. An array is a special form or a call, and an array whose first value is not a function fails with `InvalidFunctionCallError`. A list that is data is built by a function, `["list/list", 1, 2]` at the time and `["array/make", 1, 2]` since April 2026, or written inside `quote`.

**Consequences.** A call of a misspelled or unbound name fails where it is written, instead of becoming a list that travels on through the program. The property test that every array of primitives evaluates to itself was deleted, and the tests of `begin`, `define`, `eval`, and `lambda` were rewritten to expect the new error. The README at the time said that all JSON is valid Lion code; the README written for 0.1.0 says that arrays are always treated as executable expressions.

**Alternatives considered.**

- Keep auto-quoting: an array whose first value is not a function evaluates to the array of its evaluated elements. The commit that removed it calls it too magical.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `array-without-function-head`: `error`. "an array whose first value is not a function fails with `InvalidFunctionCallError`"
- Replaced by a later word: `list/list` is removed. "A list that is data is built by a function, `["list/list", 1, 2]` at the time and `["array/make", 1, 2]` since April 2026, or written inside `quote`."
- Holds when Lion is run: `array/make` exists. "A list that is data is built by a function, `["list/list", 1, 2]` at the time and `["array/make", 1, 2]` since April 2026, or written inside `quote`."
- Stated, not checked by running Lion: `list-auto-quote` is removed. "The auto-quoting of lists was removed."
- Stated, not checked by running Lion: rule `non-call-arrays-are-lists` is withdrawn. "The auto-quoting of lists was removed."
- Holds when Lion is run: rule `arrays-are-never-data` holds. "An array is always a special form or a call, never a list that evaluates to itself"
- Holds when Lion is run: `array-first-element-not-function` is `error`. "an array whose first value is not a function fails with `InvalidFunctionCallError`"
- Holds when Lion is run: `array-first-element-not-string` is `error`. "an array whose first value is not a function fails with `InvalidFunctionCallError`"
- Holds when Lion is run: `array-first-element-unbound-string` is `error`. "A call of a misspelled or unbound name fails where it is written, instead of becoming a list that travels on through the program."
- Holds when Lion is run: `array-of-primitives` is `error`. "The property test that every array of primitives evaluates to itself was deleted"
- Holds when Lion is run: `InvalidFunctionCallError` exists. "an array whose first value is not a function fails with `InvalidFunctionCallError`"

<a id="lambda-arity"></a>

## lambda-arity

Now: `strict`.

- 2026-04-01 `lambda-arity`: `extra-arguments-ignored`: "A lambda still ignores arguments past its parameters, as in JavaScript, so host code can call it as a callback." (`c771be4`, `2026-11-13-core-0.8.0.json`, `356e74a`, `arity-rule.json`)
- 2026-11-20 `lambda-arity`: `strict` over `extra-arguments-ignored`, was `extra-arguments-ignored`: "A lambda takes as many arguments as it has parameters, and a call with any other number fails in the one form of message every function uses" (`lambda-takes-its-parameters.json`)

<a id="lambda-takes-its-parameters"></a>

### A lambda takes as many arguments as it has parameters, and a callback gives a function as many as it takes

Recorded 2026-11-20 in `history/notes/lambda-takes-its-parameters.json`.

**Context.** Library functions, relations, schemas, aggregates, and graph algorithms took a set number of arguments and refused any other with one form of message, but a lambda ignored arguments past its parameters, as in JavaScript, so that host code could call it as a callback: `[["lambda", ["a"], "a"], 1, 2, 3]` was `1`. A lambda given too few failed with `ArgumentMismatchError`, whose message named no function and no count. So a Lion programmer had two arity rules to remember. The Clef run (`research/runs/clef/`) ranked refusing extra arguments to a lambda among the first ideas to adopt, as Racket does, and the user decided it on 2026-11-20.

**Decision.** A lambda takes as many arguments as it has parameters, and a call with any other number fails in the one form of message every function uses: `["lambda",["a"],"a"] takes 1 argument but got 3.`, or, for a lambda a `define` bound, `"next" takes 1 argument but got 2.` `func/callback`, where host code meets a Lion function, gives the function as many of the host's arguments as it takes, so `Array.prototype.map` can call a lambda or a library function of one parameter through it.

**Consequences.** `ArgumentMismatchError` is gone: a lambda's wrong count is a `LogicError`, as every other function's is. A program that called a lambda with extra arguments, by mistake or to ignore them, fails until it gives the lambda what it takes. A library function handed to host code through `func/callback` no longer fails on the extra arguments `Array.prototype.map` passes. The table of `arity.test.ts` checks lambdas as well.

**Alternatives considered.**

- Keep ignoring a lambda's extra arguments, as in JavaScript. Lion had two arity rules, and a wrong call to a lambda gave a wrong answer instead of an error.
- Refuse extra arguments everywhere, callbacks too. Host code such as `Array.prototype.map` passes arguments a Lion function cannot name, so a callback would have to declare parameters it never uses.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `lambda-arity`: `strict`. "A lambda takes as many arguments as it has parameters, and a call with any other number fails in the one form of message every function uses"
- Stated, not checked by running Lion: decided `callback-arity`: `as-many-as-it-takes`. "`func/callback`, where host code meets a Lion function, gives the function as many of the host's arguments as it takes"
- Holds when Lion is run: `lambda-extra-arguments` is `error`. "A lambda takes as many arguments as it has parameters, and a call with any other number fails in the one form of message every function uses: `["lambda",["a"],"a"] takes 1 argument but got 3.`"
- Holds when Lion is run: `lambda-missing-arguments` is `error`. "A lambda takes as many arguments as it has parameters, and a call with any other number fails in the one form of message every function uses"
- Holds when Lion is run: `host-calls-library-function-extra-arguments` is `ignored`. "A library function handed to host code through `func/callback` no longer fails on the extra arguments `Array.prototype.map` passes."
- Stated, not checked by running Lion: `ArgumentMismatchError` is removed. "`ArgumentMismatchError` is gone: a lambda's wrong count is a `LogicError`, as every other function's is."
- Holds when Lion is run: rule `arity-rule` holds. "A lambda takes as many arguments as it has parameters, and a call with any other number fails in the one form of message every function uses"

<a id="record-pattern-keys"></a>

## record-pattern-keys

Now: `exact`.

- 2026-04-02 `record-pattern-keys`: `pattern-keys-only`: "A record pattern in `match` fits any record that has the pattern's keys with values that fit" (`96eed18`, `record-patterns-by-keys.json`)
- 2026-11-12 `record-pattern-keys`: `exact` over `by-keys`, was `pattern-keys-only`: "a record in `match` fits only a record with the same keys" (`fbc25a1`, `records-are-exact.json`, `schemas-are-logic.json`)

<a id="record-patterns-by-keys"></a>

### A record pattern in `match` fits any record that has the pattern's keys with values that fit

Recorded 2026-04-02 in `history/notes/record-patterns-by-keys.json`.

**Context.** `match`, added on April 2, 2026, took a value, pairs of a predicate and a function, and a fallback function, and called the function of the first predicate that returned `true` for the value. The agent told the parts of an AI model's response apart by their `type`, with a lambda for each, such as `["lambda", ["c"], ["string/equals?", [".", "c", "type"], "text"]]`.

**Decision.** A pattern can also be a record whose values are patterns. It fits a value that is a record, has every key of the pattern, and has at each of those keys a value that fits the pattern there; keys the pattern does not name are ignored, and record patterns nest. A predicate that fails or does not return a boolean does not fit. The agent's patterns became records such as `{"type": ["func/partial", "string/equals?", "text"]}`, and `func/partial` was added to build such predicates.

**Consequences.** A pattern names only the keys it cares about, so one pattern fits records of many shapes, such as response parts that carry `text` or `output` beside `type`. A pattern cannot say that a key is absent or that a record has no other keys. `@lionlang/core` 0.1.0 shipped `match` with these record patterns.

**What it asserts, checked.**

- Replaced by a later word: decided `record-pattern-keys`: `pattern-keys-only`. "A record pattern in `match` fits any record that has the pattern's keys with values that fit"
- Holds when Lion is run: `match-predicate-non-boolean-result` is `no-match`. "A predicate that fails or does not return a boolean does not fit"
- Holds when Lion is run: `func/partial` exists. "`func/partial` was added to build such predicates"
- Holds when Lion is run: `match` exists. "`match`, added on April 2, 2026, took a value, pairs of a predicate and a function, and a fallback function"
- Holds when Lion is run: `match-first-matching-pattern` is `applied`. "called the function of the first predicate that returned `true` for the value"
- Replaced by a later word: rule `record-patterns-by-keys` holds. "A record pattern in `match` fits any record that has the pattern's keys with values that fit"
- Stated, not checked by running Lion: `structural-record-patterns` exists. "A pattern can also be a record whose values are patterns"
- Replaced by a later word: `match-record-pattern-extra-keys` is `fit`. "keys the pattern does not name are ignored"
- Holds when Lion is run: `match-record-pattern-non-record` is `no-fit`. "It fits a value that is a record, has every key of the pattern, and has at each of those keys a value that fits the pattern there"
- Holds when Lion is run: `match-record-pattern-missing-key` is `no-fit`. "It fits a value that is a record, has every key of the pattern, and has at each of those keys a value that fits the pattern there"
- Holds when Lion is run: `match-record-pattern-value-mismatch` is `no-fit`. "It fits a value that is a record, has every key of the pattern, and has at each of those keys a value that fits the pattern there"
- Holds when Lion is run: `match-record-pattern-nested` is `fit`. "record patterns nest"
- Holds when Lion is run: `match-predicate-error` is `no-match`. "A predicate that fails or does not return a boolean does not fit"

<a id="records-are-exact"></a>

### A record fits only a record with the same keys, and `schema/open` allows more

Recorded 2026-11-12 in `history/notes/records-are-exact.json`.

**Context.** Before 0.7.0 a record pattern in `match` fit any record that had its keys, whatever others it had. Schemas made one rule for every place that checks a value, and under it data is a schema for itself: a value with no function in it fits exactly the values equal to it. A record that fit every record with its keys would break that, in `match` and in every other place the rule reaches: a pattern, an argument of a relation call, and the schema of a relation's rows.

**Decision.** A record fits a record with the same keys, with values that fit, wherever a value is checked against a schema. `schema/open` makes a record schema fit a record whatever other keys it has, and `schema/optional` lets a key be left out. A branch of `match` that picks by one field of a larger record opens it: `["schema/open", {"type": "refund"}]`.

**Consequences.** It is a breaking change for `match`: a branch whose pattern is the record `{"type": "refund"}` no longer takes a record that has other keys. A record in a pattern takes apart only a record with the same keys, so `["inbox", {"type": "refund", "id": "?id"}]` asks for rows of exactly that shape, and `["inbox", ["schema/open", {"type": "order", "id": "?id"}]]` also for rows with more keys. A relation's row schema names every column, or is a `schema/open` record that names some. `schema/problems` reports a key the schema does not name as a problem with only `found`.

**Alternatives considered.**

- A record pattern fits any record that has its keys, as `match` did before 0.7.0. Data would no longer fit exactly the values equal to it, which is what makes data a schema for itself; `schema/open` keeps that meaning for a pattern that wants it.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `record-pattern-keys`: `exact`. "A record fits only a record with the same keys, and `schema/open` allows more"
- Holds when Lion is run: `relation-call-open-record-pattern-extra-keys` is `fit`. "`["inbox", ["schema/open", {"type": "order", "id": "?id"}]]` also for rows with more keys"
- Holds when Lion is run: `relation-row-schema-names-some-columns` is `no-fit`. "A relation's row schema names every column, or is a `schema/open` record that names some"
- Holds when Lion is run: `schema-problems-extra-key` is `found-only`. "`schema/problems` reports a key the schema does not name as a problem with only `found`"
- Holds when Lion is run: rule `records-are-exact` holds. "A record fits a record with the same keys, with values that fit, wherever a value is checked against a schema"
- Holds when Lion is run: `schema-record-extra-keys` is `no-fit`. "A record fits a record with the same keys, with values that fit, wherever a value is checked against a schema"
- Stated, not checked by running Lion: rule `record-patterns-by-keys` is withdrawn. "Before 0.7.0 a record pattern in `match` fit any record that had its keys, whatever others it had"
- Holds when Lion is run: rule `schemas-are-logic` holds. "Schemas made one rule for every place that checks a value, and under it data is a schema for itself: a value with no function in it fits exactly the values equal to it"
- Holds when Lion is run: `match-record-pattern-extra-keys` is `no-fit`. "It is a breaking change for `match`: a branch whose pattern is the record `{"type": "refund"}` no longer takes a record that has other keys"
- Holds when Lion is run: `schema-open-record-extra-keys` is `fit`. "`schema/open` makes a record schema fit a record whatever other keys it has"
- Holds when Lion is run: `schema-optional-key-missing` is `fit`. "`schema/optional` lets a key be left out"
- Holds when Lion is run: `relation-call-record-pattern-extra-keys` is `no-fit`. "`["inbox", {"type": "refund", "id": "?id"}]` asks for rows of exactly that shape"

<a id="schemas-are-logic"></a>

### Anything is a schema, one rule says what fits it, and a schema with logic variables in it is a pattern

Recorded 2026-11-12 in `history/notes/schemas-are-logic.json`.

**Context.** Lion had no way to say what a value must be. `match` took a predicate or a record of predicates and failed on any other pattern, a relation call compared each argument with its column, so `["reading", "?sensor", "value/number?"]` matched nothing, and a check on the rows of a relation was an invariant written by hand. Schemas would touch all of these places, and the project's rule is to give such places one rule rather than one each.

**Decision.** Anything is a schema, and one rule says what fits it: a function is a predicate, a record fits a record with the same keys and values that fit, a list fits a list of the same length item by item, and any other value fits a value equal to it, so data is a schema for itself. `match`, the `schema` functions such as `schema/fits?`, `schema/problems`, and `schema/anyOf`, the arguments of a relation call, and the relation option `{"schema": "Order"}` all ask through that rule. A logic variable in a schema is its value once bound and takes the value it meets until then, so `schema/fits?`, a relation call, `=`, and `in` bind the variables of a record, a list, or a built schema: `["inbox", ["schema/open", {"type": "order", "id": "?id"}]]`. A schema check is an ordinary call, so it waits for logic variables and works under `not` and in a `find` like any other, and the schema of a relation's rows is the invariant a program could write by hand.

**Consequences.** A predicate, a relation with one column, a named schema, or a variable that holds one can stand as an argument of a relation call, so `["reading", "?sensor", "value/number?"]` asks for the readings that are numbers, and a relation as the schema of a column is a foreign key. `["schema", "Tree", {"value": "value/number?", "children": ["schema/arrayOf", "Tree"]}]` declares a named schema, one form can declare several that name each other, and snapshots write them. Programs break where they relied on the old behavior: a record in `match` fits only a record with the same keys, and a relation with several columns used as a schema is an error where it matched nothing. The change was large: code lines went from 6,035 to 7,798 and messages from 95 to 123, while the grid's cells like plain code went from 336 to 487.

**Alternatives considered.**

- Compare each argument of a relation call with the values in its column, as before 0.7.0. A function there matched nothing, since no row holds a function, so a query such as `["reading", "?sensor", "value/number?"]` had no answers.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `schema-checking`: `one-fitting-rule`. "Anything is a schema, and one rule says what fits it"
- Holds when Lion is run: `relation-call-variable-holding-schema` is `schema`. "A predicate, a relation with one column, a named schema, or a variable that holds one can stand as an argument of a relation call"
- Holds when Lion is run: `relation-as-column-schema` is `foreign-key`. "a relation as the schema of a column is a foreign key"
- Holds when Lion is run: `schema-form-mutual-reference` is `allowed`. "one form can declare several that name each other"
- Holds when Lion is run: `snapshot-named-schema` is `written`. "and snapshots write them"
- Holds when Lion is run: `match-record-pattern-extra-keys` is `no-fit`. "Programs break where they relied on the old behavior: a record in `match` fits only a record with the same keys"
- Holds when Lion is run: `relation-multi-column-as-schema` is `error`. "Programs break where they relied on the old behavior: a record in `match` fits only a record with the same keys, and a relation with several columns used as a schema is an error where it matched nothing."
- Holds when Lion is run: `schema` exists. "`["schema", "Tree", {"value": "value/number?", "children": ["schema/arrayOf", "Tree"]}]` declares a named schema"
- Holds when Lion is run: `schema/fits?` exists. "the `schema` functions such as `schema/fits?`, `schema/problems`, and `schema/anyOf`"
- Holds when Lion is run: `schema/problems` exists. "the `schema` functions such as `schema/fits?`, `schema/problems`, and `schema/anyOf`"
- Holds when Lion is run: `schema/anyOf` exists. "the `schema` functions such as `schema/fits?`, `schema/problems`, and `schema/anyOf`"
- Stated, not checked by running Lion: decided `relation-call-arguments`: `schemas`. "A predicate, a relation with one column, a named schema, or a variable that holds one can stand as an argument of a relation call"
- Stated, not checked by running Lion: `relation-schema-option` exists. "the relation option `{"schema": "Order"}`"
- Stated, not checked by running Lion: `core-code-lines` is 7798. "code lines went from 6,035 to 7,798"
- Stated, not checked by running Lion: `messages` is 123. "messages from 95 to 123"
- Stated, not checked by running Lion: `grid-cells-like-plain-code` is 487. "the grid's cells like plain code went from 336 to 487"
- Stated, not checked by running Lion: decided `record-pattern-keys`: `exact`. "a record in `match` fits only a record with the same keys"
- Holds when Lion is run: rule `schemas-are-logic` holds. "Anything is a schema, and one rule says what fits it: a function is a predicate, a record fits a record with the same keys and values that fit, a list fits a list of the same length item by item, and any other value fits a value equal to it, so data is a schema for itself."
- Holds when Lion is run: rule `schemas-are-logic` holds. "`match`, the `schema` functions such as `schema/fits?`, `schema/problems`, and `schema/anyOf`, the arguments of a relation call, and the relation option `{"schema": "Order"}` all ask through that rule."
- Holds when Lion is run: rule `schemas-are-patterns` holds. "A logic variable in a schema is its value once bound and takes the value it meets until then, so `schema/fits?`, a relation call, `=`, and `in` bind the variables of a record, a list, or a built schema"
- Holds when Lion is run: rule `waiting-rule` holds. "A schema check is an ordinary call, so it waits for logic variables and works under `not` and in a `find` like any other"
- Stated, not checked by running Lion: rule `relation-schema-is-invariant` holds. "the schema of a relation's rows is the invariant a program could write by hand"
- Holds when Lion is run: `relation-call-function-argument` is `schema`. "so `["reading", "?sensor", "value/number?"]` asks for the readings that are numbers"

<a id="library-helpers-location"></a>

## library-helpers-location

Now: `modules-lib-folder`.

- 2026-04-03 `library-helpers-location`: `modules-lib-folder` over `modules-folder`: "move shared lib into lib folder" (`f6737fa`)

<a id="closure-environment-implementation"></a>

## closure-environment-implementation

Now: `shared-mutable-frames`.

- 2026-04-04 `closure-environment-implementation`: `shared-mutable-frames` over `copy-and-sync-global`: "the same morning, each environment's bindings moved into a `Ref` that every closure over it shares" (`c63b79d`, `lexical-closures.json`)

<a id="lexical-closures"></a>

### Environments form a chain from local to global, and a lambda closes over the environment it is made in

Recorded 2026-04-04 in `history/notes/lexical-closures.json`.

**Context.** The first `lambda`, added on March 30, 2026, copied the bindings of the environment it was made in and ran its body in a new copy with its parameters added. A `define` in the body changed only that copy, so a lambda passed to `func/callback` could not set a global name, and a lambda never saw a name defined after it was made, its own among them. A comment in the code recorded that code inside a lambda had no access to the global environment.

**Decision.** Each environment holds its own bindings and points to the environment around it, and the outermost is the global environment. A name is looked up from the innermost environment outward. Calling a lambda makes a new environment of its parameters whose parent is the environment the lambda was made in, not a copy of it. `define` binds in the global environment, also inside a lambda. A first fix copied the environment at each call and wrote the global bindings back when the call ended; the same morning, each environment's bindings moved into a `Ref` that every closure over it shares.

**Consequences.** Closures nest: in `["lambda", ["x"], [["lambda", ["y"], [["lambda", ["z"], {"x": "x", "y": "y", "z": "z"}], 3]], 2]]` the innermost body sees all three parameters. A lambda sees a global defined after it was made, so it can call itself by the name it is defined under, and a callback that host code runs later can still set a global name. A `define` inside a lambda's body does not make a local name, as it would in Scheme: the README says `define` stores its value in the global environment.

**Alternatives considered.**

- A lambda that runs in a copy of the bindings it was made with, as the first `lambda` did. Code in its body could not reach the global environment: a `define` changed only the copy, and names defined later were missing.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `lambda-closure-environment`: `enclosing-environment`. "Environments form a chain from local to global, and a lambda closes over the environment it is made in"
- Holds when Lion is run: `lambda-recursion-by-defined-name` is `allowed`. "so it can call itself by the name it is defined under"
- Replaced by a later word: `host-callback-define` is `global`. "a callback that host code runs later can still set a global name"
- Stated, not checked by running Lion: decided `closure-environment-implementation`: `shared-mutable-frames`. "the same morning, each environment's bindings moved into a `Ref` that every closure over it shares"
- Holds when Lion is run: rule `lexical-closures` holds. "Calling a lambda makes a new environment of its parameters whose parent is the environment the lambda was made in, not a copy of it"
- Holds when Lion is run: `name-lookup-local-miss` is `parent-environment`. "A name is looked up from the innermost environment outward"
- Holds when Lion is run: `lambda-body-global-environment` is `accessible`. "Each environment holds its own bindings and points to the environment around it, and the outermost is the global environment"
- Replaced by a later word: `define-inside-lambda` is `global`. "`define` binds in the global environment, also inside a lambda"
- Holds when Lion is run: rule `scheme-racket-semantics` holds. "A `define` inside a lambda's body does not make a local name, as it would in Scheme"
- Holds when Lion is run: `lambda-free-variable` is `enclosing-scope`. "the innermost body sees all three parameters"
- Holds when Lion is run: `lambda-global-defined-after-creation` is `visible`. "A lambda sees a global defined after it was made"

<a id="lambda-closure-environment"></a>

## lambda-closure-environment

Now: `enclosing-environment`.

- 2026-04-04 `lambda-closure-environment`: `enclosing-environment` over `copy-of-bindings`: "Environments form a chain from local to global, and a lambda closes over the environment it is made in" (`lexical-closures.json`)

<a id="license"></a>

## license

Now: `mit`.

- 2026-04-06 `license`: `mit`: "Released under the MIT License." (`b44276c`)

<a id="site-domain"></a>

## site-domain

Now: `lionlang-dev`.

- 2026-04-06 `site-domain`: `lionlang-dev`: "lionlang.dev" (`80b6db6`)

<a id="site-examples"></a>

## site-examples

Now: `list-operations`.

- 2026-04-06 `site-examples`: `list-operations` over `lambda-example`: "Remove lambda example, add list operations" (`26bc1dc`)

<a id="core-npm-access"></a>

## core-npm-access

Now: `public`.

- 2026-04-06 `core-npm-access`: `public`: ""access": "public"" (`b33ffd1`)

<a id="package-scope"></a>

## package-scope

Now: `lionlang`.

- 2026-04-06 `package-scope`: `lionlang` over `lion`: ""name": "@lionlang/core"," (`b33ffd1`)

<a id="docs-rebase-conflicts"></a>

## docs-rebase-conflicts

Now: `resolved`.

- 2026-04-06 `docs-rebase-conflicts`: `resolved`: "conflicts resolved" (`4be765d`)

<a id="core-homepage"></a>

## core-homepage

Now: `lionlang-dev`.

- 2026-04-06 `core-homepage`: `lionlang-dev`: "The package's README, which documents the expression model, every special form and module, and host interop, and its homepage, lionlang.dev." (`2026-04-06-core-0.1.1.json`, `ca42dc0`)

<a id="core-entry-point"></a>

## core-entry-point

Now: `subpath-exports`.

- 2026-04-19 `core-entry-point`: `subpath-exports` over `barrel`: "Drop empty barrel (src/index.ts); consumers import from subpath exports." (`e16eb12`)

<a id="ui-stream-documents"></a>

## ui-stream-documents

Now: `single-source`.

- 2026-04-19 `ui-stream-documents`: `source-and-bindings` over `single-source`: "Bindings paths are flat (`/eth-price`), so they never shift" (`e16eb12`)
- 2026-04-19 `ui-stream-documents`: `single-source` over `source-and-bindings`, was `source-and-bindings`: "refactor(repl): collapse source+bindings into a single source document" (`425c226`, `ef979f3`)

<a id="ui-stream-transport"></a>

## ui-stream-transport

Now: `json-patch`.

- 2026-04-19 `ui-stream-transport`: `json-patch` over `ui-stream-message-protocol`: "Streaming uses RFC 6902 JSON Patch against two documents: the source tree and a separate bindings document. No custom stream protocol." (`e16eb12`)

<a id="ui-streaming-architecture"></a>

## ui-streaming-architecture

Now: `source-as-state`.

- 2026-04-19 `ui-streaming-architecture`: `source-as-state` over `ui-tagged-records`: "feat(repl): source-as-state UI streaming with direct React component env" (`e16eb12`, `9a1522e`)

<a id="unbound-string-semantics"></a>

## unbound-string-semantics

Now: `settled-by-scope`.

- 2026-04-19 `unbound-string-semantics`: `keep-string-fallback` over `ref-form`, `call-form`: "No language-level changes to Lion (no `ref`, no `call`, no change to string-lookup semantics)." (`e16eb12`)
- 2026-11-19 `unbound-string-semantics`: `settled-by-scope` over `keep-string-fallback`, `ref-form`, `call-form`, was `keep-string-fallback`: "A string is a name when a scope it is written in declares it, and data otherwise, settled before it runs, so a binding made later never turns data into a name." (`names-by-scope.json`)

<a id="names-by-scope"></a>

### A string means what the scopes it is written in declare, a define binds in its body, a binding can take a form's name, and a condition is true or false

Recorded 2026-11-19 in `history/notes/names-by-scope.json`.

**Context.** Lion decided at run time whether a string was a name: in `["define", "f", ["lambda", [], "status"]]` the call gave `"status"` until something defined `status`, and the value after, so the same code gave different values over time, and a binding made anywhere quietly turned data into a name. A `define` inside a lambda wrote a global, so a helper value inside a function leaked out of it; the coding agent's tool did so, overwriting a global of the same name. Twenty-five special forms, `fact`, `in`, `find`, `not`, and `some` among them, could not be parameters or definitions, and every array that named a form but had another shape failed with `["define","x"] is not a call: its first element must be a special form or evaluate to a function.`, for a form that was one. And `cond` used JavaScript truthiness, where `0` and `""` were false and `[]` was true, while a filter and the arguments of `and`, `or`, and `not` took only `true` and `false`.

**Decision.** A string is a name when a scope it is written in declares it, and data otherwise, settled before it runs, so a binding made later never turns data into a name. A scope declares its bindings from its start: a run's top scope declares the names the environment and the database bind, every name the program's top level defines, and every relation and schema the program declares; a lambda's scope declares its parameters and the names its body defines. A `define` binds in the body it stands in, a lambda's or the program's, and a name read before its `define` has run fails with `UndefinedYetError`. A new form, `set!`, changes the nearest binding of a name, as in Scheme. A parameter or a `define` can take a special form's name, and an array that starts with it is a call where the binding is in scope; a relation or schema still cannot, since its name is bound in every run of its database. An array that names a form but does not have the form's shape fails with `MalformedFormError`, which says what the form takes, with an example. A condition of `cond` must be `true` or `false`, as a filter must, and `else` always holds unless a scope declares it.

**Consequences.** The coding agent changes its message list with `set!`, and its file tool's helper values stay in the tool. Every program the docs show gives what it gave before, and the record's own programs run unchanged. Properties in `evaluation/tests/scopes.test.ts` and `special-forms/define.test.ts` check each rule, and the model interpreter the compiled evaluator is checked against reads strings the same way. Measured against main: 14,843 code lines where main has 14,438 (+2.8%), one more special form, two more kinds of error, and 32 more messages, 26 of them the forms' usage texts; the interop grid has three more rows, whose 30 cells all give what plain code gives, and no new exception.

**Alternatives considered.**

- Keep resolving strings when they run. The same code gave different values as names were bound, which no reader of the program could see from its text.
- Write every string that is data inside quote, or mark names with a sigil. Every program and fact would change, for the cases a scope already settles.
- Keep define global and add a local form. Scheme and Racket bind a define in its body; a second form would make Lion's define the one that astonishes.
- Keep refusing a form's name as a binding, with a better message. Words like fact, in, find, and some are common names in the programs agents write, and Scheme lets a binding shadow a keyword.
- Use Scheme's truth, where only false is false. null, which object/get gives for a missing key, would then hold, quietly; a condition that must be true or false fails loudly, as a filter already does.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `unbound-string-semantics`: `settled-by-scope`. "A string is a name when a scope it is written in declares it, and data otherwise, settled before it runs, so a binding made later never turns data into a name."
- Holds when Lion is run: rule `special-forms-plain-names` holds. "A parameter or a `define` can take a special form's name, and an array that starts with it is a call where the binding is in scope; a relation or schema still cannot, since its name is bound in every run of its database."
- Holds when Lion is run: `MalformedFormError` exists. "An array that names a form but does not have the form's shape fails with `MalformedFormError`, which says what the form takes, with an example."
- Holds when Lion is run: `malformed-special-form` is `says-what-the-form-takes`. "An array that names a form but does not have the form's shape fails with `MalformedFormError`, which says what the form takes, with an example."
- Stated, not checked by running Lion: decided `condition-truth`: `true-or-false`. "A condition of `cond` must be `true` or `false`, as a filter must, and `else` always holds unless a scope declares it."
- Holds when Lion is run: `cond-zero-condition` is `error`. "A condition of `cond` must be `true` or `false`, as a filter must, and `else` always holds unless a scope declares it."
- Holds when Lion is run: `cond-empty-string-condition` is `error`. "A condition of `cond` must be `true` or `false`, as a filter must, and `else` always holds unless a scope declares it."
- Holds when Lion is run: `cond-null-condition` is `error`. "A condition of `cond` must be `true` or `false`, as a filter must, and `else` always holds unless a scope declares it."
- Holds when Lion is run: `cond-string-condition` is `error`. "A condition of `cond` must be `true` or `false`, as a filter must, and `else` always holds unless a scope declares it."
- Stated, not checked by running Lion: `cond-else` is `holds-unless-declared`. "A condition of `cond` must be `true` or `false`, as a filter must, and `else` always holds unless a scope declares it."
- Holds when Lion is run: `define-inside-lambda` is `local`. "A `define` binds in the body it stands in, a lambda's or the program's, and a name read before its `define` has run fails with `UndefinedYetError`."
- Holds when Lion is run: rule `strings-settled-by-scope` holds. "A string is a name when a scope it is written in declares it, and data otherwise, settled before it runs, so a binding made later never turns data into a name."
- Holds when Lion is run: `setLocalBinding` exists. "A `define` binds in the body it stands in, a lambda's or the program's, and a name read before its `define` has run fails with `UndefinedYetError`."
- Holds when Lion is run: rule `lexical-closures` holds. "A `define` binds in the body it stands in, a lambda's or the program's, and a name read before its `define` has run fails with `UndefinedYetError`."
- Stated, not checked by running Lion: rule `cond-truthiness` is withdrawn. "A condition of `cond` must be `true` or `false`, as a filter must, and `else` always holds unless a scope declares it."
- Holds when Lion is run: rule `scheme-racket-semantics` holds. "A condition of `cond` must be `true` or `false`, as a filter must, and `else` always holds unless a scope declares it."
- Stated, not checked by running Lion: decided `define-scope`: `body`. "A `define` binds in the body it stands in, a lambda's or the program's, and a name read before its `define` has run fails with `UndefinedYetError`."
- Holds when Lion is run: `host-callback-define` is `local`. "A `define` binds in the body it stands in, a lambda's or the program's, and a name read before its `define` has run fails with `UndefinedYetError`."
- Holds when Lion is run: `UndefinedYetError` exists. "A `define` binds in the body it stands in, a lambda's or the program's, and a name read before its `define` has run fails with `UndefinedYetError`."
- Holds when Lion is run: `set!` exists. "A new form, `set!`, changes the nearest binding of a name, as in Scheme."
- Stated, not checked by running Lion: decided `form-name-bindings`: `shadow-in-scope`. "A parameter or a `define` can take a special form's name, and an array that starts with it is a call where the binding is in scope; a relation or schema still cannot, since its name is bound in every run of its database."
- Holds when Lion is run: `define-special-form-name` is `accepted`. "A parameter or a `define` can take a special form's name, and an array that starts with it is a call where the binding is in scope; a relation or schema still cannot, since its name is bound in every run of its database."
- Holds when Lion is run: `lambda-special-form-name-parameter` is `accepted`. "A parameter or a `define` can take a special form's name, and an array that starts with it is a call where the binding is in scope; a relation or schema still cannot, since its name is bound in every run of its database."

<a id="bun-install-linker"></a>

## bun-install-linker

Now: `hoisted`.

- 2026-09-17 `bun-install-linker`: `hoisted`: "linker = "hoisted"" (`b60f4a1`)

<a id="editor-source-pane"></a>

## editor-source-pane

Now: `no-persistent-text-pane`.

- 2026-09-17 `editor-source-pane`: `no-persistent-text-pane` over `synchronized-source-pane`: "Two days later the CodeMirror source view was removed too, so a program is edited through the graph, its nodes, and the inspector" (`f27e671`, `graph-editor-is-the-repl.json`)

<a id="lint-generated-files"></a>

## lint-generated-files

Now: `excluded`.

- 2026-09-17 `lint-generated-files`: `excluded` over `linted`: "// Generated by TanStack Router and shadcn; validated by their upstream tooling." (`b60f4a1`)

<a id="cli-effect-cli-module"></a>

## cli-effect-cli-module

Now: `stable-effect-cli`.

- 2026-09-17 `cli-effect-cli-module`: `stable-effect-cli` over `unstable-effect-cli`: "the CLI moved from `effect/unstable/cli` to `effect/cli`" (`1b380d9`, `2026-11-03-core-0.2.0.json`, `effect-v4.json`)

<a id="effect-v4"></a>

### Lion moves from Effect 3 to Effect 4

Recorded 2026-09-17 in `history/notes/effect-v4.json`.

**Context.** Lion's evaluator, standard library, tests, and other packages were written with Effect 3, `effect` `^3.21.0`. Effect 4 renamed and reshaped APIs the code used, such as `Schema.decodeUnknown`, `Schema.Tuple`, and `Effect.catchAll`, and in September 2026 it was a release candidate.

**Decision.** On September 17, 2026, every package moved to Effect `4.0.0-rc.115`, with `@effect/vitest` to match, and the code was ported: `Schema.decodeUnknownEffect` for `Schema.decodeUnknown`, `Schema.Tuple([a, b])` for `Schema.Tuple(a, b)`, and `Effect.catch` for `Effect.catchAll`. The release of `@lionlang/core` 0.2.0 on November 3 moved to the stable 4.1.2, and the CLI moved from `effect/unstable/cli` to `effect/cli`.

**Consequences.** `run` returns an Effect 4 `Effect`, so from `@lionlang/core` 0.2.0 on a host runs Lion with Effect 4, and the README says that the evaluator runs on Effect v4. The examples in `AGENTS.md` use the Effect 4 APIs. `@lionlang/cli`, added four days after the move, was built on Effect 4's CLI module from its first commit.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `effect-version`: `effect-4`. "Lion moves from Effect 3 to Effect 4"
- Holds when Lion is run: rule `effect-v4` holds. "Lion moves from Effect 3 to Effect 4"
- Stated, not checked by running Lion: decided `cli-effect-cli-module`: `stable-effect-cli`. "the CLI moved from `effect/unstable/cli` to `effect/cli`"
- Holds when Lion is run: `evaluate-result` is `effect`. "`run` returns an Effect 4 `Effect`"
- Holds when Lion is run: `effect` exists. "every package moved to Effect `4.0.0-rc.115`"
- Holds when Lion is run: `effect-package-version` is `effect-4-1-2`. "moved to the stable 4.1.2"

<a id="effect-version"></a>

## effect-version

Now: `effect-4`.

- 2026-09-17 `effect-version`: `effect-4` over `effect-3`: "Lion moves from Effect 3 to Effect 4" (`cbb11e3`, `1b380d9`, `2026-11-03-core-0.2.0.json`, `effect-v4.json`)

<a id="editor-graph-library"></a>

## editor-graph-library

Now: `react-flow-elk`.

- 2026-09-17 `editor-graph-library`: `react-flow-elk`: "**Graph:** React Flow for interaction and bounded rendering, with ELK layered layout in a module worker." (`bdc6d89`)

<a id="editor-json-parser"></a>

## editor-json-parser

Now: `jsonc-parser-strict`.

- 2026-09-17 `editor-json-parser`: `jsonc-parser-strict`: "`jsonc-parser` configured for strict JSON" (`bdc6d89`)

<a id="editor-json-strictness"></a>

## editor-json-strictness

Now: `strict-json`.

- 2026-09-17 `editor-json-strictness`: `strict-json` over `normalize`: "The deliberate limitation is strict JSON: comments and trailing commas are diagnostics, not silently normalized." (`bdc6d89`)

<a id="editor-text-component"></a>

## editor-text-component

Now: `codemirror-6`.

- 2026-09-17 `editor-text-component`: `codemirror-6`: "**Editor:** CodeMirror 6 with the JSON language package." (`bdc6d89`)

<a id="jev-evaluation-trigger"></a>

## jev-evaluation-trigger

Now: `explicit-run`.

- 2026-09-18 `jev-evaluation-trigger`: `explicit-run` over `live`: "Jev programs are always explicit-run to prevent accidental network requests." (`af779dc`)

<a id="graph-value-flow-direction"></a>

## graph-value-flow-direction

Now: `left-to-right`.

- 2026-09-18 `graph-value-flow-direction`: `left-to-right` over `right-to-left`: "fix(repl): lay out graph flow left to right" (`18e3ae1`, `c2360e9`)

<a id="editor-workspace-layout"></a>

## editor-workspace-layout

Now: `full-width-graph`.

- 2026-09-20 `editor-workspace-layout`: `full-width-graph` over `graph-and-inspector-panes`: "The semantic graph owns the full remaining width: there is no persistent inspector, outline, or result sidebar." (`a564abc`)

<a id="graph-branch-folding"></a>

## graph-branch-folding

Now: `always-expanded`.

- 2026-09-21 `graph-branch-folding`: `always-expanded` over `collapsible-branches`: "Semantic branches remain expanded." (`3567d25`)

<a id="output-dock-collapsing"></a>

## output-dock-collapsing

Now: `collapsible`.

- 2026-09-21 `output-dock-collapsing`: `always-open` over `collapsible`: "The dock remains open and updates in place for subsequent runs." (`3567d25`)
- 2026-09-22 `output-dock-collapsing`: `collapsible` over `always-open`, was `always-open`: "fix(repl): make output drawer collapsible" (`cfd42a9`)

<a id="completion-proof-storage"></a>

## completion-proof-storage

Now: `outside-git`.

- 2026-09-21 `completion-proof-storage`: `outside-git` over `committed`: "Do not commit proof into git." (`a7c2a88`)

<a id="graph-edge-direction"></a>

## graph-edge-direction

Now: `value-to-consumer`.

- 2026-09-21 `graph-edge-direction`: `value-to-consumer` over `parent-to-child`: "Value-to-consumer sumi edges carry role labels and arrowheads so the graph shows evaluation flow" (`907cfd5`)

<a id="cli-packaging"></a>

## cli-packaging

Now: `bundled-core-and-editor`.

- 2026-09-21 `cli-packaging`: `bundled-core-and-editor`: "Its build bundles `@lionlang/core` into the command and copies the editor's build output into the package, so an installed CLI needs neither the monorepo nor a separate editor." (`cli-bundles-editor.json`)

<a id="cli-bundles-editor"></a>

### `@lionlang/cli` carries its own copy of `@lionlang/core` and the built graph editor, so it is released with every core release

Recorded 2026-09-21 in `history/notes/cli-bundles-editor.json`.

**Context.** Until September 2026 a Lion program ran only from TypeScript, through `run`, and the graph editor ran from the monorepo with `bun run dev --filter=@lionlang/repl`. A project could not evaluate a Lion file or open the editor without writing host code or checking out the repository.

**Decision.** `@lionlang/cli`, built on Effect's CLI module, adds the `lion` command. `lion program.json` checks the file as a Lion expression, evaluates it with the standard library, and prints the result as JSON, and `lion repl` serves the production graph editor on `127.0.0.1:3000`, with `--host` and `--port` to change it. Its build bundles `@lionlang/core` into the command and copies the editor's build output into the package, so an installed CLI needs neither the monorepo nor a separate editor.

**Consequences.** A change to the core or to the editor reaches users of the CLI only in a new CLI release. Every release of `@lionlang/core` since 0.2.0 ships a new `@lionlang/cli` beside it, and the changelog says which core each one bundles, such as `@lionlang/cli` 0.2.0 with `@lionlang/core` 0.3.0. The CLI has its own version numbers, starting at 0.1.0 with core 0.2.0.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `cli-packaging`: `bundled-core-and-editor`. "Its build bundles `@lionlang/core` into the command and copies the editor's build output into the package, so an installed CLI needs neither the monorepo nor a separate editor."
- Holds when Lion is run: `cli-input-validation` is `lion-expression-schema`. "`lion program.json` checks the file as a Lion expression, evaluates it with the standard library, and prints the result as JSON"
- Holds when Lion is run: `cli-evaluation-environment` is `stdlib`. "`lion program.json` checks the file as a Lion expression, evaluates it with the standard library, and prints the result as JSON"
- Holds when Lion is run: `cli-core-dependency` is `bundled`. "Its build bundles `@lionlang/core` into the command and copies the editor's build output into the package"
- Holds when Lion is run: `cli-editor` is `bundled`. "Its build bundles `@lionlang/core` into the command and copies the editor's build output into the package"
- Stated, not checked by running Lion: `core-release-ships-cli` is `new-cli-release`. "Every release of `@lionlang/core` since 0.2.0 ships a new `@lionlang/cli` beside it"
- Stated, not checked by running Lion: `cli-0-2-0-bundled-core` is `core-0-3-0`. "such as `@lionlang/cli` 0.2.0 with `@lionlang/core` 0.3.0"
- Stated, not checked by running Lion: `cli-0-1-0-bundled-core` is `core-0-2-0`. "The CLI has its own version numbers, starting at 0.1.0 with core 0.2.0."
- Holds when Lion is run: rule `cli-bundles-editor` holds. "`@lionlang/cli` carries its own copy of `@lionlang/core` and the built graph editor, so it is released with every core release"
- Holds when Lion is run: `@lionlang/cli` exists. "`@lionlang/cli`, built on Effect's CLI module, adds the `lion` command."
- Holds when Lion is run: `lion` exists. "`@lionlang/cli`, built on Effect's CLI module, adds the `lion` command."
- Holds when Lion is run: `lion-repl` exists. "`lion repl` serves the production graph editor on `127.0.0.1:3000`, with `--host` and `--port` to change it"
- Holds when Lion is run: `lion-repl-host` exists. "`lion repl` serves the production graph editor on `127.0.0.1:3000`, with `--host` and `--port` to change it"
- Holds when Lion is run: `lion-repl-port` exists. "`lion repl` serves the production graph editor on `127.0.0.1:3000`, with `--host` and `--port` to change it"
- Holds when Lion is run: `lion-repl-default-host` is `loopback`. "`lion repl` serves the production graph editor on `127.0.0.1:3000`"
- Stated, not checked by running Lion: `lion-repl-default-port` is 3000. "`lion repl` serves the production graph editor on `127.0.0.1:3000`"

<a id="cli-install-scope"></a>

## cli-install-scope

Now: `project-or-global`.

- 2026-09-21 `cli-install-scope`: `project-or-global` over `global-only`: "Install `@lionlang/cli` in a project or globally:" (`2ca94fd`)

<a id="site-button-effect"></a>

## site-button-effect

Now: `still-buttons`.

- 2026-11-04 `site-button-effect`: `still-buttons` over `magnetic-buttons`: "Redesigned lionlang.dev: an interactive expression-graph background that follows the cursor and ripples on clicks and evaluations, a self-typing hero that cycles through verified Lion programs, and new Graph Editor and Packages sections covering `@lionlang/cli`, `@lionlang/typesafe-ai`, and Effect 4.1. Buttons stay put under the cursor." (`2026-11-10-core-0.3.0.json`, `ab082c3`)

<a id="docs-example-results"></a>

## docs-example-results

Now: `run-real-core`.

- 2026-11-04 `docs-example-results`: `run-real-core` over `typed-results`: "Every example on lionlang.dev runs on the real `@lionlang/core`, and the docs build writes each example's real result" (`live-examples-run-real-core.json`)

<a id="live-examples-run-real-core"></a>

### Every example on lionlang.dev runs on the real `@lionlang/core`, and the docs build writes each example's real result

Recorded 2026-11-04 in `history/notes/live-examples-run-real-core.json`.

**Context.** The example cards on lionlang.dev showed code with its result typed in beside it as a `// =>` comment, under a line saying that every snippet runs against the standard library. Nothing ran those results, so a change to Lion could leave a card showing a result Lion no longer gives.

**Decision.** Every example card is an editor. Its program runs on `@lionlang/core` in a Web Worker, which the private `@lionlang/site-runtime` package bundles into `docs/lion-worker.js`, and runs again as the reader types; the card shows the result, a typed error, or `console/log` output, and stops a runaway program after 1.5 seconds. The docs page is built from one fragment per document, and the build runs every example with the evaluator the page uses, writes its real result, and fails on an unexpected error, an example too slow for the browser, or a link to a missing id. The site-runtime tests fail when `docs.html` is not what its fragments build, and the pages load their assets with a `?v=` hash, so a cached worker never runs a new page's examples.

**Consequences.** The docs cannot drift from Lion: an example's result on the page is what Lion gave when the page was built. A change to the core rebuilds `docs/lion-worker.js`, and each logic feature of 0.4.0 shipped with its own live card. The browser's limits became Lion's to meet. A 3,000-answer query hit the 1.5 second limit until the worker stopped yielding to the scheduler, and the goal-directed card was rewritten with left recursion after its first version timed out. A visitor with the 0.2.0 worker cached saw the new logic examples fail with `InvalidFunctionCallError`, which is why the asset URLs carry a version.

**Alternatives considered.**

- Code with its result typed in beside it, as the cards showed before. Nothing checked a typed result against Lion. The docs build writes each result from a run, so the docs cannot drift from Lion.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `docs-example-results`: `run-real-core`. "Every example on lionlang.dev runs on the real `@lionlang/core`, and the docs build writes each example's real result"
- Holds when Lion is run: `site-example-runaway-program` is `terminated`. "stops a runaway program after 1.5 seconds"
- Stated, not checked by running Lion: `site-example-time-limit-seconds` is 1.5. "stops a runaway program after 1.5 seconds"
- Holds when Lion is run: `docs-page-out-of-date` is `tests-fail`. "The site-runtime tests fail when `docs.html` is not what its fragments build"
- Holds when Lion is run: `site-asset-urls` is `hash-versioned`. "the pages load their assets with a `?v=` hash, so a cached worker never runs a new page's examples"
- Stated, not checked by running Lion: decided `site-asset-caching`: `hash-versioned-urls`. "the pages load their assets with a `?v=` hash, so a cached worker never runs a new page's examples"
- Holds when Lion is run: `site-cached-worker-with-new-page` is `never-paired`. "A visitor with the 0.2.0 worker cached saw the new logic examples fail with `InvalidFunctionCallError`, which is why the asset URLs carry a version"
- Stated, not checked by running Lion: rule `rebuild-site-worker-after-core-change` holds. "A change to the core rebuilds `docs/lion-worker.js`"
- Holds when Lion is run: `site-worker-scheduler-yield` is `prevented`. "A 3,000-answer query hit the 1.5 second limit until the worker stopped yielding to the scheduler"
- Stated, not checked by running Lion: `site-goal-directed-example-right-recursive` is `timed-out`. "the goal-directed card was rewritten with left recursion after its first version timed out"
- Stated, not checked by running Lion: decided `goal-directed-example-recursion`: `left-recursion`. "the goal-directed card was rewritten with left recursion after its first version timed out"
- Holds when Lion is run: rule `live-examples-run-real-core` holds. "the build runs every example with the evaluator the page uses, writes its real result, and fails on an unexpected error, an example too slow for the browser, or a link to a missing id"
- Holds when Lion is run: `docs-example-unexpected-error` is `build-fails`. "the build runs every example with the evaluator the page uses, writes its real result, and fails on an unexpected error, an example too slow for the browser, or a link to a missing id"
- Holds when Lion is run: `docs-example-too-slow` is `build-fails`. "the build runs every example with the evaluator the page uses, writes its real result, and fails on an unexpected error, an example too slow for the browser, or a link to a missing id"
- Holds when Lion is run: `docs-link-to-missing-id` is `build-fails`. "the build runs every example with the evaluator the page uses, writes its real result, and fails on an unexpected error, an example too slow for the browser, or a link to a missing id"
- Stated, not checked by running Lion: `site-live-example-editors` exists. "Every example card is an editor"
- Holds when Lion is run: `@lionlang/site-runtime` exists. "the private `@lionlang/site-runtime` package bundles into `docs/lion-worker.js`"
- Holds when Lion is run: `build-docs` exists. "The docs page is built from one fragment per document"
- Holds when Lion is run: `site-example-output` is `result-errors-and-logs`. "the card shows the result, a typed error, or `console/log` output"

<a id="goal-directed-example-recursion"></a>

## goal-directed-example-recursion

Now: `left-recursion`.

- 2026-11-04 `goal-directed-example-recursion`: `left-recursion` over `right-recursion`: "the goal-directed card was rewritten with left recursion after its first version timed out" (`f617c07`, `live-examples-run-real-core.json`)

<a id="site-asset-caching"></a>

## site-asset-caching

Now: `hash-versioned-urls`.

- 2026-11-04 `site-asset-caching`: `hash-versioned-urls` over `plain-urls`: "the pages load their assets with a `?v=` hash, so a cached worker never runs a new page's examples" (`2026-11-10-core-0.4.0.json`, `65ae02d`, `live-examples-run-real-core.json`, `README.md`)

<a id="typecheck-scope"></a>

## typecheck-scope

Now: `sources-only`.

- 2026-11-04 `typecheck-scope`: `sources-only` over `sources-and-dist`: "typecheck sources only and after dependency builds" (`32e81b0`)

<a id="logic-paradigm"></a>

## logic-paradigm

Now: `datalog`.

- 2026-11-10 `logic-paradigm`: `datalog` over `prolog`: "`@lionlang/core` gets a Datalog-style logic layer." (`datalog-logic-layer.json`)

<a id="datalog-logic-layer"></a>

### Logic programming in Lion is Datalog, built into the Lisp as ordinary forms and values

Recorded 2026-11-10 in `history/notes/datalog-logic-layer.json`.

**Context.** Lion was a Lisp whose programs are JSON, and a program had to spell out how to find each answer. Questions about connected data, such as where a path from one node leads, are easier to state as facts, rules that derive more facts, and queries over them. A logic layer had to fit the language: its rules and queries had to be JSON like the rest of Lion, and its answers had to be plain Lion data.

**Decision.** `@lionlang/core` gets a Datalog-style logic layer. `["relation", "edge", ["from", "to"]]` binds `edge` to a relation, and calling it, as in `["edge", "a", "?b"]`, builds a goal, which is a value like any other. `fact`, `retract`, `rule`, `query`, `why`, `not`, `and`, `or`, and `=` are special forms, and an unbound `"?name"` string evaluates to a logic variable, while a bound name still wins. Answers are computed bottom-up with semi-naive evaluation and kept until a fact or rule changes. Rules are checked for safety when they are added, negation is stratified, and `why` explains any derived fact as a tree of rules, facts, checks, and absences.

**Consequences.** Evaluation starts from the facts, and rules only combine values that already exist, so it always stops, and the answer does not depend on the order rules are written in. The price is expressiveness: a recursive rule cannot invent new values. A rule that negates its own head, directly or through others, has no stratum and is rejected when it is added. Each `run` gets its own database, and a host passes `{ database }` as the third argument of `run` to share one across runs. The logic features that came later, such as aggregates, keys, snapshots, invariants, and graph algorithms, are forms of the same database.

**Alternatives considered.**

- Prolog, which answers a question by searching backward from it and trying rules in order. A Prolog query can run forever, and its answer can depend on the order the rules were written in.
- Rules and queries in a syntax of their own, as most logic languages have. In Lion a goal is a value, so it can be stored, passed to a function, built by a lambda, and combined with `and`, `or`, and `not`, and answers come back as ordinary records. That keeps the logic layer inside the language.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `logic-paradigm`: `datalog`. "`@lionlang/core` gets a Datalog-style logic layer."
- Holds when Lion is run: `why` exists. "`fact`, `retract`, `rule`, `query`, `why`, `not`, `and`, `or`, and `=` are special forms"
- Holds when Lion is run: `not` exists. "`fact`, `retract`, `rule`, `query`, `why`, `not`, `and`, `or`, and `=` are special forms"
- Holds when Lion is run: `and` exists. "`fact`, `retract`, `rule`, `query`, `why`, `not`, `and`, `or`, and `=` are special forms"
- Holds when Lion is run: `or` exists. "`fact`, `retract`, `rule`, `query`, `why`, `not`, `and`, `or`, and `=` are special forms"
- Holds when Lion is run: `=` exists. "`fact`, `retract`, `rule`, `query`, `why`, `not`, `and`, `or`, and `=` are special forms"
- Holds when Lion is run: `relation-call` is `goal`. "calling it, as in `["edge", "a", "?b"]`, builds a goal, which is a value like any other"
- Holds when Lion is run: `unbound-question-mark-string` is `logic-variable`. "an unbound `"?name"` string evaluates to a logic variable, while a bound name still wins"
- Holds when Lion is run: `bound-question-mark-string` is `bound-value`. "an unbound `"?name"` string evaluates to a logic variable, while a bound name still wins"
- Stated, not checked by running Lion: `logic-evaluation-strategy` is `semi-naive`. "Answers are computed bottom-up with semi-naive evaluation and kept until a fact or rule changes."
- Holds when Lion is run: `logic-answer-cache` is `until-facts-or-rules-change`. "Answers are computed bottom-up with semi-naive evaluation and kept until a fact or rule changes."
- Stated, not checked by running Lion: decided `logic-syntax`: `ordinary-forms-and-values`. "In Lion a goal is a value, so it can be stored, passed to a function, built by a lambda, and combined with `and`, `or`, and `not`, and answers come back as ordinary records."
- Holds when Lion is run: `rule-safety-check-time` is `when-added`. "Rules are checked for safety when they are added"
- Holds when Lion is run: `why-derived-fact` is `explanation-tree`. "`why` explains any derived fact as a tree of rules, facts, checks, and absences"
- Replaced by a later word: `negation-through-recursion` is `error`. "A rule that negates its own head, directly or through others, has no stratum and is rejected when it is added."
- Holds when Lion is run: `rule-order-answers` is `independent`. "the answer does not depend on the order rules are written in"
- Holds when Lion is run: `run-logic-database` is `fresh-per-run`. "Each `run` gets its own database"
- Stated, not checked by running Lion: `run-database-option` exists. "a host passes `{ database }` as the third argument of `run` to share one across runs"
- Stated, not checked by running Lion: decided `question-mark-name-precedence`: `binding-wins`. "an unbound `"?name"` string evaluates to a logic variable, while a bound name still wins"
- Holds when Lion is run: rule `datalog-logic-layer` holds. "Logic programming in Lion is Datalog, built into the Lisp as ordinary forms and values"
- Holds when Lion is run: `relation` exists. "`["relation", "edge", ["from", "to"]]` binds `edge` to a relation"
- Holds when Lion is run: `fact` exists. "`fact`, `retract`, `rule`, `query`, `why`, `not`, `and`, `or`, and `=` are special forms"
- Holds when Lion is run: `retract` exists. "`fact`, `retract`, `rule`, `query`, `why`, `not`, `and`, `or`, and `=` are special forms"
- Holds when Lion is run: `rule` exists. "`fact`, `retract`, `rule`, `query`, `why`, `not`, `and`, `or`, and `=` are special forms"
- Holds when Lion is run: `query` exists. "`fact`, `retract`, `rule`, `query`, `why`, `not`, `and`, `or`, and `=` are special forms"

<a id="logic-syntax"></a>

## logic-syntax

Now: `ordinary-forms-and-values`.

- 2026-11-10 `logic-syntax`: `ordinary-forms-and-values` over `own-syntax`: "In Lion a goal is a value, so it can be stored, passed to a function, built by a lambda, and combined with `and`, `or`, and `not`, and answers come back as ordinary records." (`datalog-logic-layer.json`)

<a id="question-mark-name-precedence"></a>

## question-mark-name-precedence

Now: `binding-wins`.

- 2026-11-10 `question-mark-name-precedence`: `binding-wins` over `logic-variable`: "an unbound `"?name"` string evaluates to a logic variable, while a bound name still wins" (`04632de`, `datalog-logic-layer.json`)

<a id="termination-check"></a>

## termination-check

Now: `weak-acyclicity`.

- 2026-11-10 `termination-check`: `no-computed-values-in-recursion` over `head-only-check`: "The head variables of a recursive rule must come from facts: bound by a relation goal, or by `=` or `in` from such variables or from plain values." (`recursion-cannot-compute-values.json`)
- 2026-11-13 `termination-check`: `weak-acyclicity` over `no-computed-values-in-recursion`, was `no-computed-values-in-recursion`: "The check that evaluation finishes is weak acyclicity, one rule for computed and invented values. Values flow from the columns a rule's body reads to the columns of its head, and a rule may make a new value for a column, by computing it or inventing it, as long as that value never flows back, through the rules, into making another. `["rule", ["b", "?x", ["number/add", "?x", 10]], ["a", "?x"]]` with `["rule", ["a", "?x"], ["b", "?x", "?y"]]` used to be refused, since any computed value in a recursive rule's head was, and is now accepted. Every program accepted before is still accepted. A computed value that flows back is refused with the same message as before. An invented one is refused with `Rule [...] invents a value for "?m" in its head while recursing, which may never finish. Invent the value in a rule that does not recurse.`" (`786fdc0`, `existential-rules.json`)

<a id="recursion-cannot-compute-values"></a>

### A recursive rule cannot compute new values for its head, so evaluation always ends

Recorded 2026-11-10 in `history/notes/recursion-cannot-compute-values.json`.

**Context.** Datalog evaluation ends because rules only combine values that already exist. A recursive rule that computes a value, as `["number/add", "?n", 1]` does, can derive a new row every round forever. The logic layer rejected a recursive rule that computed a value in its head, but the same value could come in through `=` or `in`: `["rule", ["c", "?m"], ["c", "?n"], ["=", "?m", ["number/add", "?n", 1]]]` invented values forever, and evaluation never finished despite the documented guarantee.

**Decision.** The head variables of a recursive rule must come from facts: bound by a relation goal, or by `=` or `in` from such variables or from plain values. A rule that breaks this is rejected when it is added, with an error that suggests computing the value in a non-recursive rule or aggregating it with a lattice aggregate, which may compute its value while recursing.

**Consequences.** Evaluation of rules always finishes. Values that come from facts are fine, so `["=", "?m", "?to"]` with `?to` from a relation still works in a recursive rule. The price is expressiveness: a value that grows along a recursion, such as a distance, is computed with a lattice aggregate, and recursion through one stops when no value improves or fails with an error after 10,000 rounds.

**Alternatives considered.**

- Check only the head of a recursive rule, as the logic layer first did. `=` and `in` in the body let a recursive rule invent values anyway, and evaluation never finished.

**What it asserts, checked.**

- Replaced by a later word: decided `termination-check`: `no-computed-values-in-recursion`. "The head variables of a recursive rule must come from facts: bound by a relation goal, or by `=` or `in` from such variables or from plain values."
- Holds when Lion is run: `lattice-recursion-still-improving` is `error`. "recursion through one stops when no value improves or fails with an error after 10,000 rounds"
- Replaced by a later word: rule `recursion-cannot-compute-values` holds. "A recursive rule cannot compute new values for its head, so evaluation always ends"
- Replaced by a later word: `recursive-rule-head-variable-source` is `facts`. "The head variables of a recursive rule must come from facts"
- Holds when Lion is run: `recursive-rule-computed-value-through-unify` is `error`. "A rule that breaks this is rejected when it is added"
- Holds when Lion is run: `recursive-rule-computed-value-through-in` is `error`. "A rule that breaks this is rejected when it is added"
- Stated, not checked by running Lion: `recursive-computed-value-error-hint` is `non-recursive-rule-or-lattice-aggregate`. "with an error that suggests computing the value in a non-recursive rule or aggregating it with a lattice aggregate"
- Holds when Lion is run: `recursive-rule-lattice-aggregate-computed-value` is `allowed`. "aggregating it with a lattice aggregate, which may compute its value while recursing"
- Holds when Lion is run: `recursive-rule-unify-from-fact-value` is `allowed`. "Values that come from facts are fine, so `["=", "?m", "?to"]` with `?to` from a relation still works in a recursive rule."
- Holds when Lion is run: rule `lattice-recursion` holds. "a value that grows along a recursion, such as a distance, is computed with a lattice aggregate"

<a id="aggregation-through-recursion"></a>

## aggregation-through-recursion

Now: `lattice-aggregates-only`.

- 2026-11-10 `aggregation-through-recursion`: `never`: "aggregation is stratified like negation: it cannot go through recursion, every rule for an aggregated relation must aggregate the same way, and aggregated relations cannot also have facts" (`beddbed`)
- 2026-11-10 `aggregation-through-recursion`: `lattice-aggregates-only` over `never`, `any-aggregate`, was `never`: "Recursion may aggregate only through lattice aggregates, whose values move one way" (`000fa16`, `2026-11-10-core-0.4.0.json`, `lattice-recursion.json`)

<a id="lattice-recursion"></a>

### Recursion may aggregate only through lattice aggregates, whose values move one way

Recorded 2026-11-10 in `history/notes/lattice-recursion.json`.

**Context.** Aggregates in rule heads were stratified like negation: a relation could aggregate only relations computed in full before it, never through recursion. So a recursive rule could not keep the smallest distance to each node, and minimum distances and shortest paths could not be written as rules. A sum or a count of a partial result is wrong, but a minimum of one is only not yet final.

**Decision.** `aggregate/min`, `aggregate/max`, and the new `aggregate/shortest` and `aggregate/union` are lattice aggregates: a group's value only moves one way as matches arrive. A recursive rule can aggregate with them and compute the aggregated value, as in `["rule", ["dist", "?to", ["aggregate/min", ["number/add", "?d", "?km"]]], ["dist", "?via", "?d"], ["road", "?via", "?to", "?km"]]`. Each group keeps its best value, and rounds re-run the rules on rows that improved until nothing improves. Every relation in a cycle through an aggregate must aggregate, so a replaced value never strands rows derived from it. Other aggregates still cannot recurse.

**Consequences.** Minimum distances and shortest paths are rules, and `why` explains a minimum with the chain that produced it. A cycle that would improve forever, such as a negative-weight cycle under `min`, fails with an error after 10,000 rounds instead of running forever. `aggregate/shortest` breaks ties by the smaller value, so results never depend on match order. lionlang.dev has a live Shortest distances card.

**Alternatives considered.**

- Keep every aggregate out of recursion, as aggregates in rule heads first shipped. Minimum distances and shortest paths could not be expressed.
- Let any aggregate recurse. A sum or a count over a partial result is wrong, not just unfinished. Only an aggregate whose value moves one way gives a partial result that is never wrong.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `aggregation-through-recursion`: `lattice-aggregates-only`. "Recursion may aggregate only through lattice aggregates, whose values move one way"
- Stated, not checked by running Lion: rule `stratified-aggregation` is withdrawn. "Aggregates in rule heads were stratified like negation: a relation could aggregate only relations computed in full before it, never through recursion"
- Holds when Lion is run: `why-lattice-minimum` is `producing-chain`. "`why` explains a minimum with the chain that produced it"
- Holds when Lion is run: `lattice-recursion-still-improving` is `error`. "A cycle that would improve forever, such as a negative-weight cycle under `min`, fails with an error after 10,000 rounds instead of running forever"
- Stated, not checked by running Lion: `lattice-max-rounds` is 10000. "A cycle that would improve forever, such as a negative-weight cycle under `min`, fails with an error after 10,000 rounds instead of running forever"
- Holds when Lion is run: `aggregate-shortest-tie` is `smaller-value`. "`aggregate/shortest` breaks ties by the smaller value, so results never depend on match order"
- Holds when Lion is run: rule `order-independent-results` holds. "`aggregate/shortest` breaks ties by the smaller value, so results never depend on match order"
- Stated, not checked by running Lion: `site-card-shortest-distances` exists. "lionlang.dev has a live Shortest distances card"
- Holds when Lion is run: rule `lattice-recursion` holds. "`aggregate/min`, `aggregate/max`, and the new `aggregate/shortest` and `aggregate/union` are lattice aggregates: a group's value only moves one way as matches arrive"
- Holds when Lion is run: `aggregate/shortest` exists. "`aggregate/min`, `aggregate/max`, and the new `aggregate/shortest` and `aggregate/union` are lattice aggregates: a group's value only moves one way as matches arrive"
- Holds when Lion is run: `aggregate/union` exists. "`aggregate/min`, `aggregate/max`, and the new `aggregate/shortest` and `aggregate/union` are lattice aggregates: a group's value only moves one way as matches arrive"
- Holds when Lion is run: `recursive-rule-aggregate-min` is `allowed`. "A recursive rule can aggregate with them and compute the aggregated value"
- Holds when Lion is run: `recursive-rule-lattice-aggregate-computed-value` is `allowed`. "A recursive rule can aggregate with them and compute the aggregated value"
- Holds when Lion is run: `lattice-group-value` is `keeps-best`. "Each group keeps its best value, and rounds re-run the rules on rows that improved until nothing improves"
- Holds when Lion is run: `lattice-cycle-non-aggregating-relation` is `error`. "Every relation in a cycle through an aggregate must aggregate, so a replaced value never strands rows derived from it"
- Holds when Lion is run: `recursive-rule-aggregate-sum` is `error`. "Other aggregates still cannot recurse"

<a id="query-evaluation"></a>

## query-evaluation

Now: `goal-directed-magic-sets`.

- 2026-11-10 `query-evaluation`: `goal-directed-magic-sets` over `full-bottom-up`: "Lion rewrites the rules with the magic-sets technique" (`2026-11-10-core-0.4.0.json`, `f4c7c4c`, `goal-directed-magic-sets.json`)

<a id="goal-directed-magic-sets"></a>

### A query with a known argument runs a magic-sets rewrite and gives the answers full evaluation gives

Recorded 2026-11-10 in `history/notes/goal-directed-magic-sets.json`.

**Context.** Bottom-up evaluation derives every fact a program implies, while a query usually needs far less: the paths from one node do not need the paths from every other node. A query for the paths from one node of a 3,000-node chain would derive about 4.5 million paths in full.

**Decision.** When a query gives a rule-defined relation a known argument, such as `"a"` in `["path", "a", "?to"]`, Lion rewrites the rules with the magic-sets technique: each relation gets a copy for that pattern of known arguments, guarded by magic relations that pass the known values down through the rule bodies. Known arguments are values, variables that earlier goals bind, and values computed from them. Inside a rule only values and variables bound from facts count, so a rewritten rule never asks about values without end. Relations that are aggregated, computed by an algorithm, or negated, and what they depend on, are computed in full first. The rewrite changes how much is computed, never what the answers are, and `new LogicDatabase({ goalDirected: false })` turns it off.

**Consequences.** The query along the 3,000-node chain returns in milliseconds. Tests run a corpus of programs both ways and require the same answers. Comparing the two ways on 2,000 generated programs found a query whose argument was not JSON data failing where full evaluation found no answers; such an argument now counts as unknown. Answers can come in a different order, so the `"order"` query option is the way to fix one. How a recursive rule is written matters: with a known start, recursion on the left asks only about that start, while recursion on the right asks about every node the paths pass through.

**Alternatives considered.**

- Let values that functions compute inside a rule drive the rewrite. A rewritten rule could then ask about new values without end. Values computed by functions never drive the rewrite inside a rule, so it still finishes.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `query-evaluation`: `goal-directed-magic-sets`. "Lion rewrites the rules with the magic-sets technique"
- Holds when Lion is run: `goal-directed-option` exists. "`new LogicDatabase({ goalDirected: false })` turns it off"
- Holds when Lion is run: `goal-directed-non-json-argument-known` is `unknown`. "such an argument now counts as unknown"
- Stated, not checked by running Lion: `goal-directed-answer-order` is `may-differ`. "Answers can come in a different order, so the `"order"` query option is the way to fix one."
- Holds when Lion is run: `goal-directed-left-recursion-known-start` is `asks-start-only`. "with a known start, recursion on the left asks only about that start, while recursion on the right asks about every node the paths pass through"
- Holds when Lion is run: `goal-directed-right-recursion-known-start` is `asks-every-node`. "with a known start, recursion on the left asks only about that start, while recursion on the right asks about every node the paths pass through"
- Stated, not checked by running Lion: `chain-3000-full-evaluation-paths-millions` is 4.5. "A query for the paths from one node of a 3,000-node chain would derive about 4.5 million paths in full."
- Stated, not checked by running Lion: `generated-programs-compared` is 2000. "Comparing the two ways on 2,000 generated programs"
- Stated, not checked by running Lion: decided `rule-computed-values-in-rewrite`: `never-drive`. "Values computed by functions never drive the rewrite inside a rule, so it still finishes."
- Holds when Lion is run: rule `goal-directed-magic-sets` holds. "The rewrite changes how much is computed, never what the answers are"
- Stated, not checked by running Lion: rule `goal-directed-full-equivalence-tested` holds. "Tests run a corpus of programs both ways and require the same answers."
- Holds when Lion is run: `goal-directed-vs-full-answers` is `same`. "The rewrite changes how much is computed, never what the answers are"
- Holds when Lion is run: `goal-directed-query-computed-argument` is `known`. "Known arguments are values, variables that earlier goals bind, and values computed from them."
- Holds when Lion is run: `goal-directed-query-argument-bound-by-unify` is `known`. "Known arguments are values, variables that earlier goals bind, and values computed from them."
- Holds when Lion is run: `goal-directed-rule-computed-argument` is `unknown`. "Inside a rule only values and variables bound from facts count, so a rewritten rule never asks about values without end."
- Holds when Lion is run: `goal-directed-aggregated-relation` is `computed-in-full`. "Relations that are aggregated, computed by an algorithm, or negated, and what they depend on, are computed in full first."

<a id="rule-computed-values-in-rewrite"></a>

## rule-computed-values-in-rewrite

Now: `never-drive`.

- 2026-11-10 `rule-computed-values-in-rewrite`: `never-drive` over `drive-rewrite`: "Values computed by functions never drive the rewrite inside a rule, so it still finishes." (`goal-directed-magic-sets.json`)

<a id="keyed-relation-fact-semantics"></a>

## keyed-relation-fact-semantics

Now: `upsert`.

- 2026-11-10 `keyed-relation-fact-semantics`: `upsert` over `add-row-beside`: "A fact whose key is already present replaces the old row, like an upsert" (`2026-11-10-core-0.4.0.json`, `2b64585`, `keyed-relations-upsert.json`)

<a id="keyed-relations-upsert"></a>

### A keyed relation holds one row per key, and a fact whose key is present replaces the row

Recorded 2026-11-10 in `history/notes/keyed-relations-upsert.json`.

**Context.** A relation was a set of rows. A `fact` added a row beside any other row with the same id, and only `retract` removed one. So a row that stands for the current state of something, such as an order and its status, became two rows when the status changed, unless the old row was retracted first.

**Decision.** A record after the columns gives a relation a key: `["relation", "order", ["id", "status"], {"key": ["id"]}]` holds at most one row per key. A fact whose key is already present replaces the old row, like an upsert, and when one `fact` form repeats a key the last row wins. A key can span several columns, and a single column can be written without the list. Rules may derive rows of a keyed relation, but two different rows with one key are an error that names both, in goal-directed queries too.

**Consequences.** Changing an order's status is one `fact` form, as the order desk tutorial shows. `retract` still removes a row only when every column matches. Declaring a relation again, for example in a later run that shares the database, must repeat its columns and key. Relation indexes drop deleted rows in place instead of being rebuilt.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `keyed-relation-fact-semantics`: `upsert`. "A fact whose key is already present replaces the old row, like an upsert"
- Holds when Lion is run: `relation-redeclared-differently` is `error`. "Declaring a relation again, for example in a later run that shares the database, must repeat its columns and key."
- Stated, not checked by running Lion: `relation-index-deletion` is `in-place`. "Relation indexes drop deleted rows in place instead of being rebuilt."
- Holds when Lion is run: rule `keyed-relations-upsert` holds. "A keyed relation holds one row per key, and a fact whose key is present replaces the row"
- Stated, not checked by running Lion: `relation-option-key` exists. "A record after the columns gives a relation a key"
- Holds when Lion is run: `keyed-relation-fact-existing-key` is `replaces`. "A fact whose key is already present replaces the old row, like an upsert"
- Holds when Lion is run: `keyed-relation-repeated-key-in-one-fact-form` is `last-wins`. "when one `fact` form repeats a key the last row wins"
- Holds when Lion is run: `relation-key-several-columns` is `allowed`. "A key can span several columns, and a single column can be written without the list."
- Holds when Lion is run: `relation-key-single-column-without-list` is `allowed`. "A key can span several columns, and a single column can be written without the list."
- Holds when Lion is run: `keyed-relation-rules-derive-conflicting-rows` is `error`. "Rules may derive rows of a keyed relation, but two different rows with one key are an error that names both, in goal-directed queries too."
- Holds when Lion is run: `keyed-relation-retract-partial-match` is `no-change`. "`retract` still removes a row only when every column matches."

<a id="database-save-format"></a>

## database-save-format

Now: `lion-program`.

- 2026-11-10 `database-save-format`: `lion-program`: "`["snapshot"]` returns a Lion program of `relation`, `fact`, and `rule` forms that rebuilds the current database." (`56af8ed`, `snapshots-are-programs.json`)

<a id="snapshots-are-programs"></a>

### A logic database is saved as a Lion program of forms that rebuild it

Recorded 2026-11-10 in `history/notes/snapshots-are-programs.json`.

**Context.** A logic database lived only in memory. Each `run` got its own, and a host could pass `{ database }` to share one across runs, but Lion had no way to save one, so the `lion` command line could not keep facts and rules from one run to the next.

**Decision.** `["snapshot"]` returns a Lion program of `relation`, `fact`, and `rule` forms that rebuilds the current database. Strings that would load as something else, such as relation names, bound names, namespaced names, and `?names`, are written inside `quote`, and so are lists and records. Rules are written from their evaluated goals, so aggregates, `in`, `=`, `not`, `or`, and algorithm goals round-trip. `saveDatabase` and `loadDatabase` in `@lionlang/core/logic/snapshot` do the same from TypeScript, and `lion program.json --database store.json` loads a snapshot file, runs the program, and saves it back, one form and one fact per line.

**Consequences.** A saved database is ordinary Lion that can be read, edited, diffed, and run, and evaluating it into an empty database gives the same answers. A database passed to `run` binds its relations by name, so later runs query them without declaring them again. A program and its snapshot must behave the same, and later changes kept them so: invariants are saved after the rules, a function is written under the name the environment gives it, and a waiting `cond`, record, or lambda is written as its form. A rule or invariant counts as one the database holds when a snapshot would write it the same way.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `database-save-format`: `lion-program`. "`["snapshot"]` returns a Lion program of `relation`, `fact`, and `rule` forms that rebuilds the current database."
- Holds when Lion is run: `snapshot-rule-round-trip` is `round-trips`. "Rules are written from their evaluated goals, so aggregates, `in`, `=`, `not`, `or`, and algorithm goals round-trip."
- Holds when Lion is run: `cli-database-file-format` is `one-form-and-fact-per-line`. "one form and one fact per line"
- Holds when Lion is run: `run-database-relations-bound-by-name` is `bound`. "A database passed to `run` binds its relations by name, so later runs query them without declaring them again."
- Holds when Lion is run: `snapshot-invariants-position` is `after-rules`. "invariants are saved after the rules"
- Holds when Lion is run: `snapshot-rule-holding-function` is `written-by-environment-name`. "a function is written under the name the environment gives it"
- Holds when Lion is run: `snapshot-rule-holding-lambda` is `written-as-form`. "a waiting `cond`, record, or lambda is written as its form"
- Holds when Lion is run: `rule-identity` is `snapshot-form`. "A rule or invariant counts as one the database holds when a snapshot would write it the same way."
- Holds when Lion is run: rule `snapshots-are-programs` holds. "A saved database is ordinary Lion that can be read, edited, diffed, and run, and evaluating it into an empty database gives the same answers."
- Holds when Lion is run: rule `equivalent-programs-equivalent` holds. "A program and its snapshot must behave the same"
- Holds when Lion is run: `snapshot` exists. "`["snapshot"]` returns a Lion program"
- Holds when Lion is run: `saveDatabase` exists. "`saveDatabase` and `loadDatabase` in `@lionlang/core/logic/snapshot` do the same from TypeScript"
- Holds when Lion is run: `loadDatabase` exists. "`saveDatabase` and `loadDatabase` in `@lionlang/core/logic/snapshot` do the same from TypeScript"
- Holds when Lion is run: `cli-database-flag` exists. "`lion program.json --database store.json` loads a snapshot file, runs the program, and saves it back"
- Holds when Lion is run: `snapshot-string-that-loads-as-something-else` is `quoted`. "Strings that would load as something else, such as relation names, bound names, namespaced names, and `?names`, are written inside `quote`"
- Holds when Lion is run: `snapshot-lists-and-records` is `quoted`. "and so are lists and records"

<a id="site-worker-scheduler"></a>

## site-worker-scheduler

Now: `prevent-scheduler-yield`.

- 2026-11-10 `site-worker-scheduler`: `prevent-scheduler-yield` over `yield-to-scheduler`: "The live examples on lionlang.dev spent most of a long evaluation idle: the evaluator yielded to the browser scheduler every few thousand steps, and each yield waited on a clamped `setTimeout`. The site worker no longer yields, since the page already stops runaway programs, so a 3,000-answer logic query in the browser went from about 1.8 s (past the 1.5 s limit) to about 150 ms." (`2026-11-10-core-0.4.0.json`, `59f142e`)

<a id="database-change-atomicity"></a>

## database-change-atomicity

Now: `all-or-nothing`.

- 2026-11-11 `database-change-atomicity`: `all-or-nothing` over `partial`: "A change to the logic database is all or nothing" (`2026-11-11-core-0.5.0.json`, `47ea840`, `all-or-nothing-changes.json`)

<a id="all-or-nothing-changes"></a>

### A change to the logic database is all or nothing, keeps every invariant, and adds nothing the database already holds

Recorded 2026-11-11 in `history/notes/all-or-nothing-changes.json`.

**Context.** A `retract` with one invalid fact still removed the facts listed before it, so a failed form left the database half changed. Running a setup program again against a database saved with `lion --database` added each rule a second time, so aggregates counted every match twice. And a program could check a condition on its data only when it asked: a query with the `"assert"` option checked it once, when the query ran.

**Decision.** `["invariant", goal, {"assert": "none"}]` keeps a query assertion in the database: the goal must have no answers, or with `"some"` at least one, when it is added and after every later change. Every `fact`, `retract`, and `rule` form is checked against every invariant once it has made all of its changes, and a form that fails, whether on a bad fact, a broken invariant, or an error while checking one, leaves the database exactly as it was, facts in the same order. Adding a rule or invariant the database already holds, one a snapshot would write the same way, changes nothing, as adding a fact or declaring a relation the same way already did.

**Consequences.** One rule answers what a failed form leaves behind: nothing. Several facts that only make sense together go in one `fact` form, and each later form is checked against the result. Invariants are answered the way queries are, with goal-directed rewriting, aggregates, and graph algorithms, and they are saved in snapshots after the rules and enforced by `lion --database`. Running a setup again, or loading a snapshot onto the database it came from, keeps one copy of each rule.

**Alternatives considered.**

- A new keyword for invariants. The query option `"assert"` already said that a question must have no answers, or some. An invariant reuses it, compiles its goal like a query, and fails in the same words, so there is no second vocabulary to learn, and anything a query can ask, an invariant can require.
- Make one run, rather than one form, the unit of change. One form keeps the rule simple, lets facts that only make sense together go in a single `fact` form, and checks each later form against the result.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `database-change-atomicity`: `all-or-nothing`. "A change to the logic database is all or nothing"
- Holds when Lion is run: `retract-with-invalid-fact` is `no-change`. "a form that fails, whether on a bad fact, a broken invariant, or an error while checking one, leaves the database exactly as it was"
- Holds when Lion is run: `fact-breaking-invariant` is `no-change`. "a form that fails, whether on a bad fact, a broken invariant, or an error while checking one, leaves the database exactly as it was"
- Holds when Lion is run: `invariant-check-error` is `change-undone`. "a form that fails, whether on a bad fact, a broken invariant, or an error while checking one, leaves the database exactly as it was"
- Holds when Lion is run: `failed-change-fact-order` is `preserved`. "leaves the database exactly as it was, facts in the same order"
- Holds when Lion is run: `re-add-rule` is `no-change`. "Adding a rule or invariant the database already holds, one a snapshot would write the same way, changes nothing"
- Holds when Lion is run: `re-add-invariant` is `no-change`. "Adding a rule or invariant the database already holds, one a snapshot would write the same way, changes nothing"
- Holds when Lion is run: `rule-identity` is `snapshot-form`. "one a snapshot would write the same way"
- Holds when Lion is run: `begin-forms-invariant-check` is `each-separately`. "Several facts that only make sense together go in one `fact` form, and each later form is checked against the result."
- Holds when Lion is run: `invariant-evaluation` is `like-queries`. "Invariants are answered the way queries are, with goal-directed rewriting, aggregates, and graph algorithms"
- Holds when Lion is run: `snapshot-invariants-position` is `after-rules`. "they are saved in snapshots after the rules and enforced by `lion --database`"
- Stated, not checked by running Lion: decided `invariant-syntax`: `query-assert-option`. "An invariant reuses it, compiles its goal like a query, and fails in the same words, so there is no second vocabulary to learn"
- Holds when Lion is run: `cli-database-invariants` is `enforced`. "they are saved in snapshots after the rules and enforced by `lion --database`"
- Holds when Lion is run: `cli-database-rerun-setup` is `one-copy`. "Running a setup again, or loading a snapshot onto the database it came from, keeps one copy of each rule."
- Stated, not checked by running Lion: `invariant-failure-message` is `same-as-query-assertion`. "compiles its goal like a query, and fails in the same words"
- Stated, not checked by running Lion: decided `database-change-unit`: `form`. "One form keeps the rule simple, lets facts that only make sense together go in a single `fact` form, and checks each later form against the result."
- Holds when Lion is run: rule `all-or-nothing-changes` holds. "a form that fails, whether on a bad fact, a broken invariant, or an error while checking one, leaves the database exactly as it was, facts in the same order"
- Holds when Lion is run: rule `idempotent-additions` holds. "Adding a rule or invariant the database already holds, one a snapshot would write the same way, changes nothing, as adding a fact or declaring a relation the same way already did."
- Holds when Lion is run: `invariant` exists. "`["invariant", goal, {"assert": "none"}]` keeps a query assertion in the database"
- Holds when Lion is run: `invariant-not-holding-when-added` is `error`. "the goal must have no answers, or with `"some"` at least one, when it is added and after every later change"
- Holds when Lion is run: `invariant-checked-on-change` is `every-fact-retract-rule-form`. "Every `fact`, `retract`, and `rule` form is checked against every invariant once it has made all of its changes"
- Holds when Lion is run: `invariant-check-timing` is `after-whole-form`. "Every `fact`, `retract`, and `rule` form is checked against every invariant once it has made all of its changes"

<a id="database-change-unit"></a>

## database-change-unit

Now: `form`.

- 2026-11-11 `database-change-unit`: `form` over `run`: "One form keeps the rule simple, lets facts that only make sense together go in a single `fact` form, and checks each later form against the result." (`all-or-nothing-changes.json`)

<a id="feature-design-principle"></a>

## feature-design-principle

Now: `least-astonishment`.

- 2026-11-11 `feature-design-principle`: `least-astonishment`: "Lion's features and semantics are designed by the principle of least astonishment" (`least-astonishment.json`)

<a id="least-astonishment"></a>

### Lion's features and semantics are designed by the principle of least astonishment

Recorded 2026-11-11 in `history/notes/least-astonishment.json`.

**Context.** Lion's value comes from features that compose, so one surprising interaction costs more than a missing feature. Surprises sat where features met: a failed `retract` left partial changes behind, and running a setup again against a saved database counted every aggregate match twice. Nothing written down told a contributor how a new feature should behave beside the others.

**Decision.** Before adding a feature or changing how something behaves, ask what someone who already knows Lion would expect it to do, on its own and combined with every existing feature, and make it do that. Reuse the vocabulary Lion has before inventing more. When a feature needs a rule, follow the rule a similar feature already has, and when that rule falls short, change it for every feature at once. Walk through the combinations, keep equivalent programs equivalent, such as a program and its snapshot or goal-directed and full evaluation, and point out surprising behavior and fix it instead of building on it. AGENTS.md and CLAUDE.md state the principle, and the docs explain the rules features share on a page of their own.

**Consequences.** Invariants reuse the query option `"assert"` and fail in the words of a failed query assertion. Every form that changes the database is all or nothing, and adding what the database already holds changes nothing. The waiting rule and the asking rule each replaced a list of special cases with one rule, and each added to AGENTS.md the pairs it keeps equivalent: an expression over a logic variable and the same expression with the value in its place, and a question asked in a rule and the same question asked in plain code with the rule's variables bound. Where results may differ, such as answer order without the `"order"` option, the docs say so.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `feature-design-principle`: `least-astonishment`. "Lion's features and semantics are designed by the principle of least astonishment"
- Stated, not checked by running Lion: decided `invariant-syntax`: `query-assert-option`. "Invariants reuse the query option `"assert"` and fail in the words of a failed query assertion"
- Holds when Lion is run: rule `all-or-nothing-changes` holds. "Every form that changes the database is all or nothing"
- Holds when Lion is run: rule `idempotent-additions` holds. "adding what the database already holds changes nothing"
- Holds when Lion is run: rule `waiting-rule` holds. "The waiting rule and the asking rule each replaced a list of special cases with one rule"
- Holds when Lion is run: rule `asking-rule` holds. "The waiting rule and the asking rule each replaced a list of special cases with one rule"
- Holds when Lion is run: rule `equivalent-programs-equivalent` holds. "an expression over a logic variable and the same expression with the value in its place, and a question asked in a rule and the same question asked in plain code with the rule's variables bound"
- Holds when Lion is run: rule `equivalent-programs-equivalent` holds. "Where results may differ, such as answer order without the `"order"` option, the docs say so"
- Stated, not checked by running Lion: rule `least-astonishment` holds. "ask what someone who already knows Lion would expect it to do, on its own and combined with every existing feature, and make it do that"
- Stated, not checked by running Lion: rule `reuse-what-exists` holds. "Reuse the vocabulary Lion has before inventing more"
- Holds when Lion is run: rule `one-rule-everywhere` holds. "When a feature needs a rule, follow the rule a similar feature already has, and when that rule falls short, change it for every feature at once"
- Stated, not checked by running Lion: rule `walk-through-combinations` holds. "Walk through the combinations"
- Holds when Lion is run: rule `equivalent-programs-equivalent` holds. "keep equivalent programs equivalent, such as a program and its snapshot or goal-directed and full evaluation"
- Stated, not checked by running Lion: rule `dont-build-on-surprises` holds. "point out surprising behavior and fix it instead of building on it"
- Holds when Lion is run: `docs-consistent-semantics-page` exists. "the docs explain the rules features share on a page of their own"
- Stated, not checked by running Lion: `invariant-failure-message` is `same-as-query-assertion`. "Invariants reuse the query option `"assert"` and fail in the words of a failed query assertion"

<a id="invariant-syntax"></a>

## invariant-syntax

Now: `query-assert-option`.

- 2026-11-11 `invariant-syntax`: `query-assert-option`: "Invariants reuse the query option `"assert"` and fail in the words of a failed query assertion" (`47ea840`, `all-or-nothing-changes.json`, `least-astonishment.json`, `designing-features.md`)

<a id="javascript-json-disagreement"></a>

## javascript-json-disagreement

Now: `follow-json`.

- 2026-11-11 `javascript-json-disagreement`: `follow-json` over `follow-javascript`: "Where JavaScript and JSON disagree, Lion follows JSON, everywhere the case comes up." (`values-are-json.json`)

<a id="non-finite-arithmetic"></a>

## non-finite-arithmetic

Now: `arithmetic-error`.

- 2026-11-11 `non-finite-arithmetic`: `arithmetic-error` over `infinity-or-nan`: "Arithmetic whose result is not a finite number, such as division by zero or an overflow, fails with the new `ArithmeticError`" (`2026-11-11-core-0.5.0.json`, `4efc928`, `values-are-json.json`)

<a id="string-argument-order"></a>

## string-argument-order

Now: `text-first`.

- 2026-11-11 `string-argument-order`: `text-first` over `search-first`: "`string/startsWith`, `string/endsWith`, `string/includes`, and `string/indexOf` take the text first, as the README documented and as the rest of the library does; they read their arguments the other way around before. `string/indexOf` returns a number, or `-1`." (`2026-11-11-core-0.5.0.json`, `4efc928`)

<a id="docs-organization"></a>

## docs-organization

Now: `diataxis`.

- 2026-11-11 `docs-organization`: `diataxis`: "[lionlang.dev/docs.html](https://lionlang.dev/docs.html): 35 documents organized by the Diátaxis framework into tutorials, how-to guides, reference, and explanation, covering every form, function, command, and semantic of Lion. Its 110 live examples run on the evaluator, and the page's build writes each example's real result and fails on an unexpected error or a broken link, so the docs cannot drift from Lion." (`2026-11-11-core-0.5.0.json`, `b5f87d4`, `README.md`)

<a id="aggregate-representation"></a>

## aggregate-representation

Now: `waiting-call`.

- 2026-11-12 `aggregate-representation`: `waiting-call` over `aggregate-class`: "For hosts, `@lionlang/core/logic/terms` changed. `markPure` and `isPureFunction` are removed, since every function waits. The `Negation`, `Conjunction`, `Disjunction`, `Unification`, and `Membership` classes are one `LogicForm` class, tested with `isForm`. The `Aggregate` class is removed: an aggregate is a waiting call. `relationInfo` is now `relationOf`, and `RelationValue`, `isRelationValue`, and `isLogicTerm` are removed." (`2026-11-12-core-0.6.0.json`, `1b2d50b`)

<a id="and-or-evaluation"></a>

## and-or-evaluation

Now: `short-circuit`.

- 2026-11-12 `and-or-evaluation`: `short-circuit` over `evaluate-all`: "`and` and `or` stop at the first argument that decides them, as in Scheme, so `["and", false, ["number/divide", 1, 0]]` is `false`." (`aef67af`, `scheme-where-unclear.json`)

<a id="scheme-where-unclear"></a>

### Where the behavior of a base form is unclear, Lion does what Scheme does

Recorded 2026-11-12 in `history/notes/scheme-where-unclear.json`.

**Context.** Lion is a Lisp, and some of its base forms left open what Scheme and Racket settle. `and` and `or` evaluated every argument, so `["and", false, ["number/divide", 1, 0]]` was an error instead of `false`. Later, when every library function came to say how many arguments it takes, functions such as `number/add` needed an answer to how many that is.

**Decision.** Where a base form's behavior is unclear, Lion follows Scheme and Racket, and AGENTS.md states that Lion's semantics are approximately those of Scheme and Racket, plus the logic layer. `and` and `or` stop at the first argument that decides them, as in Scheme, so `["and", false, ["number/divide", 1, 0]]` is `false`. `number/add`, `number/multiply`, `number/min`, `number/max`, `string/concat`, and `array/concat` combine one or more arguments from left to right, as their Scheme counterparts do. `string/join` takes a string to put before the last item, as `#:before-last` does in Racket.

**Consequences.** `and` and `or` no longer evaluate the arguments after the one that decides them, which changes a program that relied on an error or a side effect there. `["number/add", 1, 2, 3]` is 6. The match is approximate: the logic layer comes on top, so once an argument of `and` or `or` is a goal, they combine goals.

**Alternatives considered.**

- Evaluate every argument of `and` and `or`, as Lion did before 0.6.0. An argument after the one that decides the result could still fail, so `["and", false, ["number/divide", 1, 0]]` was an error instead of `false`.

**What it asserts, checked.**

- Holds when Lion is run: rule `scheme-racket-semantics` holds. "Where a base form's behavior is unclear, Lion follows Scheme and Racket"
- Holds when Lion is run: `combining-functions-several-arguments` is `combine-left-to-right`. "`number/add`, `number/multiply`, `number/min`, `number/max`, `string/concat`, and `array/concat` combine one or more arguments from left to right, as their Scheme counterparts do."
- Holds when Lion is run: `string-join-before-last` is `before-last-string`. "`string/join` takes a string to put before the last item, as `#:before-last` does in Racket."
- Holds when Lion is run: `string/join` exists. "`string/join` takes a string to put before the last item"
- Holds when Lion is run: `goal-in-and` is `kept`. "once an argument of `and` or `or` is a goal, they combine goals"
- Holds when Lion is run: `and-after-false` is `not-evaluated`. "`and` and `or` stop at the first argument that decides them, as in Scheme"
- Holds when Lion is run: `add-more-than-two-arguments` is `sum`. "combine one or more arguments from left to right, as their Scheme counterparts do"
- Stated, not checked by running Lion: decided `unclear-base-form-behavior`: `follow-scheme-racket`. "Where a base form's behavior is unclear, Lion follows Scheme and Racket"
- Stated, not checked by running Lion: decided `and-or-evaluation`: `short-circuit`. "`and` and `or` stop at the first argument that decides them, as in Scheme, so `["and", false, ["number/divide", 1, 0]]` is `false`."
- Replaced by a later word: decided `combining-function-arity`: `one-or-more`. "combine one or more arguments from left to right, as their Scheme counterparts do"
- Holds when Lion is run: `or-after-true` is `not-evaluated`. "`and` and `or` stop at the first argument that decides them, as in Scheme"
- Holds when Lion is run: `and-after-false` is `not-evaluated`. "`and` and `or` no longer evaluate the arguments after the one that decides them, which changes a program that relied on an error or a side effect there."
- Holds when Lion is run: `or-after-true` is `not-evaluated`. "`and` and `or` no longer evaluate the arguments after the one that decides them, which changes a program that relied on an error or a side effect there."

<a id="combining-function-arity"></a>

## combining-function-arity

Now: `zero-or-more`.

- 2026-11-12 `combining-function-arity`: `one-or-more`: "combine one or more arguments from left to right, as their Scheme counterparts do" (`scheme-where-unclear.json`)
- 2026-11-21 `combining-function-arity`: `zero-or-more` over `one-or-more`, was `one-or-more`: "`number/add`, `number/multiply`, `string/concat`, and `array/concat` take any number of arguments, and none gives what combining nothing gives: 0, 1, "", and []." (`scheme-identities-and-zip.json`)

<a id="scheme-identities-and-zip"></a>

### Combining nothing gives what Scheme gives: and and or of no goals, and sums, products, and joins of no arguments

Recorded 2026-11-21 in `history/notes/scheme-identities-and-zip.json`.

**Context.** The probes of the cases R7RS-small settles found that `["and"]` and `["or"]` were refused as not well-formed, and that `number/add`, `number/multiply`, `array/concat`, and `string/concat` failed with no arguments, where Scheme's `(and)` is #t, `(or)` is #f, `(+)` is 0, `(*)` is 1, `(append)` is (), and `(string-append)` is "". The README said these functions combine one or more arguments "as +, *, min, max, string-append, and append do in Scheme", which held of `min` and `max` only, and the decision `combining-function-arity` had chosen one or more. On 2026-11-21 the user chose to fix the six cases. The record `r7rs-departures-decided` also chose `array/zip` to serve where Scheme's `map` takes several lists.

**Decision.** `and` of no goals holds and `or` of no goals does not, in plain code and as goals in a rule, a query, or a `find`. `number/add`, `number/multiply`, `string/concat`, and `array/concat` take any number of arguments, and none gives what combining nothing gives: 0, 1, "", and []. `quantity/add` and `quantity/multiply` follow `number/add` and `number/multiply`, since a plain number is a quantity with no unit. `number/min` and `number/max` still take one or more, as Scheme's do, since no number is the smallest of none. `array/zip` pairs up the items of one or more lists: a list of the first items, then of the second, up to the end of the shortest list.

**Consequences.** The six cases leave `known.json`, since their probes now give what Scheme gives. A program that relied on one of these calls failing with no arguments now gets the identity instead; no program in the repository did. `["array/map", ["array/zip", xs, ys], f]` does what `(map f xs ys)` does, with f given each pair as a list.

**Alternatives considered.**

- Keep one or more, and say in the README that Scheme's take zero. A call with nothing to combine has an answer every Scheme programmer expects, and failing on it is a departure with no reason of Lion's own.
- Let array/map take several lists, as Scheme's map does. The record r7rs-departures-decided keeps array/map's arguments as they are, data first, and a function that pairs lists up composes with every function that takes one list.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `combining-function-arity`: `zero-or-more`. "`number/add`, `number/multiply`, `string/concat`, and `array/concat` take any number of arguments, and none gives what combining nothing gives: 0, 1, "", and []."
- Holds when Lion is run: `r7rs-4.2.1-or-no-arguments` is `false`. "`and` of no goals holds and `or` of no goals does not"
- Holds when Lion is run: `array/zip` exists. "`array/zip` pairs up the items of one or more lists: a list of the first items, then of the second, up to the end of the shortest list."
- Stated, not checked by running Lion: decided `empty-and-or`: `true-and-false`. "`and` of no goals holds and `or` of no goals does not, in plain code and as goals in a rule, a query, or a `find`."
- Holds when Lion is run: rule `arity-rule` holds. "`number/add`, `number/multiply`, `string/concat`, and `array/concat` take any number of arguments, and none gives what combining nothing gives: 0, 1, "", and []."
- Holds when Lion is run: `add-no-arguments` is `zero`. "none gives what combining nothing gives: 0, 1, "", and []"
- Holds when Lion is run: `r7rs-6.2.6-add-no-arguments` is `zero`. "none gives what combining nothing gives: 0, 1, "", and []"
- Holds when Lion is run: `r7rs-6.2.6-multiply-no-arguments` is `one`. "none gives what combining nothing gives: 0, 1, "", and []"
- Holds when Lion is run: `r7rs-6.7-string-append-no-arguments` is `empty-string`. "none gives what combining nothing gives: 0, 1, "", and []"
- Holds when Lion is run: `r7rs-6.4-append-no-arguments` is `empty-list`. "none gives what combining nothing gives: 0, 1, "", and []"
- Holds when Lion is run: `r7rs-4.2.1-and-no-arguments` is `true`. "`and` of no goals holds and `or` of no goals does not"

<a id="filter-truthiness"></a>

## filter-truthiness

Now: `strict-boolean`.

- 2026-11-12 `filter-truthiness`: `strict-boolean` over `truthy`: "A filter that is not true or false is an error instead of being read as truthy." (`aef67af`)

<a id="logic-form-classes"></a>

## logic-form-classes

Now: `one-logic-form-class`.

- 2026-11-12 `logic-form-classes`: `one-logic-form-class` over `class-per-form`: "For hosts, `@lionlang/core/logic/terms` changed. `markPure` and `isPureFunction` are removed, since every function waits. The `Negation`, `Conjunction`, `Disjunction`, `Unification`, and `Membership` classes are one `LogicForm` class, tested with `isForm`. The `Aggregate` class is removed: an aggregate is a waiting call. `relationInfo` is now `relationOf`, and `RelationValue`, `isRelationValue`, and `isLogicTerm` are removed." (`2026-11-12-core-0.6.0.json`, `c380ce7`)

<a id="special-form-table"></a>

## special-form-table

Now: `entry-calls-evaluator`.

- 2026-11-12 `special-form-table`: `shared-by-evaluator-and-analyzer`: "the evaluator and the analyzer share one table of special forms" (`aef67af`)
- 2026-11-12 `special-form-table`: `entry-calls-evaluator` over `lazy-table`, `table-built-at-load`, was `shared-by-evaluator-and-analyzer`: "Each entry of the table now calls its form's evaluator when a form is evaluated, and holds nothing from another module at load time." (`28ae742`)

<a id="unclear-base-form-behavior"></a>

## unclear-base-form-behavior

Now: `follow-scheme-racket`.

- 2026-11-12 `unclear-base-form-behavior`: `follow-scheme-racket`: "Where a base form's behavior is unclear, Lion follows Scheme and Racket" (`scheme-where-unclear.json`)

<a id="which-functions-wait"></a>

## which-functions-wait

Now: `every-function`.

- 2026-11-12 `which-functions-wait`: `every-function` over `pure-functions-only`: "For hosts, `@lionlang/core/logic/terms` changed. `markPure` and `isPureFunction` are removed, since every function waits. The `Negation`, `Conjunction`, `Disjunction`, `Unification`, and `Membership` classes are one `LogicForm` class, tested with `isForm`. The `Aggregate` class is removed: an aggregate is a waiting call. `relationInfo` is now `relationOf`, and `RelationValue`, `isRelationValue`, and `isLogicTerm` are removed." (`aef67af`, `waiting-rule.json`, `2026-11-12-core-0.6.0.json`, `1b2d50b`)

<a id="waiting-rule"></a>

### Whatever needs a logic variable's value waits until the variable is bound

Recorded 2026-11-12 in `history/notes/waiting-rule.json`.

**Context.** Only functions marked pure waited for a logic variable: the `number`, `string`, `boolean`, `value`, and `array` modules, and a host function marked with `markPure`. Everything else ran at once. A `cond`, `match`, or lambda that branched on a variable ran before the variable had a value, so it took the same branch for every answer: `["cond", [["number/greaterThan", "?x", 10], "big"], ["else", "small"]]` in a rule head gave `"big"` for 1, and a snapshot saved the rule with `"big"` in place of the `cond`. `eval` of a logic variable returned the variable.

**Decision.** One rule covers how evaluation meets logic variables: whatever needs a variable's value waits until it is bound, then computes what it would with the value in its place. Every function waits when it is called with a logic variable: the whole standard library, host functions as they are, and `func/partial` results. `cond`, `match`, `eval`, and records wait the same way, and so do lambdas passed to a waiting call. `logicFunction` marks a host function that takes logic values as they are.

**Consequences.** A rule can hold a `cond` or a record over its variables, such as `{"id": "?x", "twice": ["number/multiply", "?x", 2]}`, and gives for each answer what plain code gives with the value in the variable's place; 35 properties check that equivalence. `markPure` is removed. A filter must be `true` or `false`, where a value such as a number used to pass as true, and a call that fails in a rule or query names itself and its values. An aggregate call combines matches as a whole head argument and a list anywhere else, and an algorithm's input can be a variable that another goal binds. The core has 5% fewer code lines and runs 1.5 to 3 times faster on ten benchmarks.

**Alternatives considered.**

- Let only functions marked pure wait, as the logic layer first did with `markPure`. Everything else ran before its variable had a value, so a `cond`, `match`, or lambda took the same branch for every answer, and a snapshot saved that branch in place of the form.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `which-functions-wait`: `every-function`. "Every function waits when it is called with a logic variable: the whole standard library, host functions as they are, and `func/partial` results."
- Holds when Lion is run: `logic-variable-nested-in-record` is `waits`. "`cond`, `match`, `eval`, and records wait the same way, and so do lambdas passed to a waiting call."
- Holds when Lion is run: `lambda-passed-to-waiting-call` is `waits`. "`cond`, `match`, `eval`, and records wait the same way, and so do lambdas passed to a waiting call."
- Holds when Lion is run: `expression-over-variable-vs-value` is `same`. "gives for each answer what plain code gives with the value in the variable's place"
- Holds when Lion is run: `logicFunction` exists. "`logicFunction` marks a host function that takes logic values as they are."
- Holds when Lion is run: `markPure` is removed. "`markPure` is removed."
- Holds when Lion is run: `filter-non-boolean` is `error`. "A filter must be `true` or `false`, where a value such as a number used to pass as true"
- Stated, not checked by running Lion: `failed-call-in-rule-message` is `names-call-and-values`. "a call that fails in a rule or query names itself and its values"
- Holds when Lion is run: `aggregate-call-whole-head-argument` is `combines-matches`. "An aggregate call combines matches as a whole head argument and a list anywhere else"
- Holds when Lion is run: `aggregate-call-elsewhere` is `combines-list`. "An aggregate call combines matches as a whole head argument and a list anywhere else"
- Holds when Lion is run: `algorithm-input-variable` is `runs-per-binding`. "an algorithm's input can be a variable that another goal binds"
- Holds when Lion is run: rule `waiting-rule` holds. "One rule covers how evaluation meets logic variables: whatever needs a variable's value waits until it is bound, then computes what it would with the value in its place."
- Stated, not checked by running Lion: `core-code-lines-reduction-percent` is 5. "The core has 5% fewer code lines"
- Stated, not checked by running Lion: `speedup-benchmarks-min` is 1.5. "runs 1.5 to 3 times faster on ten benchmarks"
- Stated, not checked by running Lion: `speedup-benchmarks-max` is 3. "runs 1.5 to 3 times faster on ten benchmarks"
- Stated, not checked by running Lion: `waiting-equivalence-properties` is 35. "35 properties check that equivalence"
- Stated, not checked by running Lion: rule `pure-functions-wait` is withdrawn. "Only functions marked pure waited for a logic variable"
- Holds when Lion is run: `host-function-logic-variable-argument` is `waits`. "Every function waits when it is called with a logic variable: the whole standard library, host functions as they are, and `func/partial` results."
- Holds when Lion is run: `pure-function-logic-variable-argument` is `waits`. "Every function waits when it is called with a logic variable: the whole standard library, host functions as they are, and `func/partial` results."
- Holds when Lion is run: `func-partial-logic-variable-argument` is `waits`. "Every function waits when it is called with a logic variable: the whole standard library, host functions as they are, and `func/partial` results."
- Holds when Lion is run: `cond-on-logic-variable` is `waits`. "`cond`, `match`, `eval`, and records wait the same way, and so do lambdas passed to a waiting call."
- Holds when Lion is run: `match-on-logic-variable` is `waits`. "`cond`, `match`, `eval`, and records wait the same way, and so do lambdas passed to a waiting call."
- Holds when Lion is run: `eval-of-logic-variable` is `waits`. "`cond`, `match`, `eval`, and records wait the same way, and so do lambdas passed to a waiting call."

<a id="engine-derivation"></a>

## engine-derivation

Now: `on-demand-per-relation`.

- 2026-11-12 `engine-derivation`: `on-demand-per-relation` over `all-relations`: "It derives a relation's rows the first time something reads them and keeps them until a fact or rule changes, so a query that is not goal-directed derives only the relations it reads." (`c380ce7`)

<a id="goal-as-value"></a>

## goal-as-value

Now: `asked`.

- 2026-11-12 `goal-as-value`: `asked` over `goal-itself`: "Anywhere else it is asked: as a value it is `true` when it has a match and `false` when it has none" (`asking-rule.json`, `c380ce7`)

<a id="asking-rule"></a>

### Whatever needs the value of a goal asks it

Recorded 2026-11-12 in `history/notes/asking-rule.json`.

**Context.** A goal was something a rule or query matched, and little else could use one. A function or record given a relation goal was handed the goal itself, `fact` refused it, and a `cond` whose condition was a relation goal took that case whether or not the goal had a match. A goal under `not` needed every variable bound first, and an aggregate combined a goal's matches only in a rule head, so a count was never 0.

**Decision.** A goal with a relation in it is a question, and any expression can ask it. As a goal of a rule or query it still matches rows and binds variables. Anywhere else it is asked: as a value it is `true` when it has a match and `false` when it has none, in a `cond` condition, as an argument of a function, as an operand of `=` or `in`, as a value of a record, as an argument of `fact`, and as the value `match` looks at. `["find", template, goal]` returns the template's value for every match of the goal as a sorted list. When a question is asked, the variables the rule or query around it has bound are fixed, and every other variable is the question's own.

**Consequences.** A question gives in a rule what it gives in plain code with the rule's variables in place: plain code asks right away, goal-directed, and a rule, query, invariant, or `find` asks for each answer when it runs. `define`, `and`, `or`, `not`, and lambdas keep a goal as it is, so goals can still be named, combined, and passed around. A goal under `not` can join on variables of its own, an aggregate of a `find` can count 0, and a relation is a predicate for `match` and for functions such as `array/map`. The rule against negation through recursion now covers every question. The core grew 4.7% in code lines, and list callbacks run about 10% slower, since they go through the one call rule.

**Alternatives considered.**

- Hand a relation goal to a function or record as the goal itself, as before. A `cond` whose condition was a relation goal took that case whether or not the goal had a match, and `fact` refused the goal.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `goal-as-value`: `asked`. "Anywhere else it is asked: as a value it is `true` when it has a match and `false` when it has none"
- Holds when Lion is run: `relation-goal-as-unify-operand` is `asked`. "in a `cond` condition, as an argument of a function, as an operand of `=` or `in`, as a value of a record, as an argument of `fact`, and as the value `match` looks at"
- Holds when Lion is run: `relation-goal-as-in-operand` is `asked`. "in a `cond` condition, as an argument of a function, as an operand of `=` or `in`, as a value of a record, as an argument of `fact`, and as the value `match` looks at"
- Holds when Lion is run: `relation-goal-as-record-value` is `asked`. "in a `cond` condition, as an argument of a function, as an operand of `=` or `in`, as a value of a record, as an argument of `fact`, and as the value `match` looks at"
- Holds when Lion is run: `relation-goal-as-fact-argument` is `asked`. "in a `cond` condition, as an argument of a function, as an operand of `=` or `in`, as a value of a record, as an argument of `fact`, and as the value `match` looks at"
- Holds when Lion is run: `relation-goal-as-match-value` is `asked`. "in a `cond` condition, as an argument of a function, as an operand of `=` or `in`, as a value of a record, as an argument of `fact`, and as the value `match` looks at"
- Holds when Lion is run: `question-in-rule-vs-plain-code` is `same`. "A question gives in a rule what it gives in plain code with the rule's variables in place"
- Holds when Lion is run: `plain-code-question` is `asked-immediately`. "plain code asks right away, goal-directed"
- Holds when Lion is run: `question-in-rule` is `asked-per-answer`. "a rule, query, invariant, or `find` asks for each answer when it runs"
- Holds when Lion is run: `goal-in-define` is `kept`. "`define`, `and`, `or`, `not`, and lambdas keep a goal as it is, so goals can still be named, combined, and passed around."
- Holds when Lion is run: `goal-in-and` is `kept`. "`define`, `and`, `or`, `not`, and lambdas keep a goal as it is, so goals can still be named, combined, and passed around."
- Holds when Lion is run: rule `asking-rule` holds. "Whatever needs the value of a goal asks it"
- Holds when Lion is run: `goal-in-lambda` is `kept`. "`define`, `and`, `or`, `not`, and lambdas keep a goal as it is, so goals can still be named, combined, and passed around."
- Holds when Lion is run: `not-goal-unbound-variable` is `own-variable`. "A goal under `not` can join on variables of its own"
- Holds when Lion is run: `aggregate-count-of-empty-find` is `zero`. "an aggregate of a `find` can count 0"
- Holds when Lion is run: `relation-as-match-predicate` is `predicate`. "a relation is a predicate for `match` and for functions such as `array/map`"
- Holds when Lion is run: `relation-as-function-argument` is `predicate`. "a relation is a predicate for `match` and for functions such as `array/map`"
- Stated, not checked by running Lion: `core-code-lines-increase-percent` is 4.7. "The core grew 4.7% in code lines"
- Stated, not checked by running Lion: `slowdown-list-callbacks-percent` is 10. "list callbacks run about 10% slower"
- Holds when Lion is run: rule `question-variables-scoped` holds. "When a question is asked, the variables the rule or query around it has bound are fixed, and every other variable is the question's own."
- Replaced by a later word: rule `stratified-questions` holds. "The rule against negation through recursion now covers every question."
- Holds when Lion is run: `find` exists. "`["find", template, goal]` returns the template's value for every match of the goal as a sorted list."
- Holds when Lion is run: `find-result-order` is `sorted`. "`["find", template, goal]` returns the template's value for every match of the goal as a sorted list."
- Holds when Lion is run: `relation-goal-as-value` is `asked`. "as a value it is `true` when it has a match and `false` when it has none"
- Holds when Lion is run: `cond-relation-goal-condition` is `asked`. "in a `cond` condition, as an argument of a function, as an operand of `=` or `in`, as a value of a record, as an argument of `fact`, and as the value `match` looks at"
- Holds when Lion is run: `relation-goal-as-function-argument` is `asked`. "in a `cond` condition, as an argument of a function, as an operand of `=` or `in`, as a value of a record, as an argument of `fact`, and as the value `match` looks at"

<a id="benchmark-process-isolation"></a>

## benchmark-process-isolation

Now: `process-per-version`.

- 2026-11-12 `benchmark-process-isolation`: `process-per-version` over `one-process`: "`bun run bench` times a set of programs, each version in a process of its own" (`d45c397`, `measure-every-change.json`)

<a id="measure-every-change"></a>

### Measure every change to core for its code, its semantics, its speed, and how well its tests catch broken code

Recorded 2026-11-12 in `history/notes/measure-every-change.json`.

**Context.** Lion's aim is one rule in place of special cases, so that an expression gives in a rule head, a filter, a `find`, or a reloaded snapshot what it gives in plain code. Until 0.6.0 nothing in the repository counted how far Lion fell short of that, or whether a change left the code and the language simpler or harder to know. Speed and the strength of the tests were not measured either.

**Decision.** `@lionlang/metrics`, a private package, measures the working tree beside any earlier commit. `bun run measure` counts the code of `@lionlang/core` without its tests (code lines, functions, paths through functions, nesting-weighted decisions, and `instanceof` tests) and its semantics: special forms, library functions, kinds of error, distinct messages, and the exceptions of the interop grid, which runs every kind of expression in every place one can stand and compares each with plain code. `bun run bench` times a set of programs, each version in a process of its own, `bun run mutate` breaks the code in each listed place and checks that a property fails, and `bun run compare` runs the same programs on two commits. AGENTS.md asks that every change to core be measured before it is done, that the numbers go in the commit message also when they went up, and that a new exception in the grid be fixed rather than added to `KNOWN`.

**Consequences.** The grid counted 209 exceptions for 0.5.0 and 2 for 0.6.0, and every later core commit that measured it found the same 2 documented ones. Each core commit since states its numbers, including the ones that grew: schemas took the code from 6,035 to 7,798 lines, and the arity rule's commit says the rule cost more lines than the checks it replaced. A new exception fails the tests of `packages/metrics`, and a mutation no property catches is reported as `MISSED`, so a change brings a mutation and a property for each behavior it adds. Benchmark times move by a few percent between runs, so `bun run bench` is run twice.

**Alternatives considered.**

- Time both versions of the evaluator in one process. Loading both evaluators into one process slowed the second one down by up to a fifth on code that had not changed.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `core-change-measurement`: `every-change`. "Measure every change to core for its code, its semantics, its speed, and how well its tests catch broken code"
- Holds when Lion is run: rule `same-as-plain-code` holds. "an expression gives in a rule head, a filter, a `find`, or a reloaded snapshot what it gives in plain code"
- Stated, not checked by running Lion: rule `measure-every-change` holds. "AGENTS.md asks that every change to core be measured before it is done"
- Stated, not checked by running Lion: rule `measurements-in-commit-message` holds. "that the numbers go in the commit message also when they went up"
- Stated, not checked by running Lion: rule `report-what-measured` holds. "Each core commit since states its numbers, including the ones that grew"
- Holds when Lion is run: rule `no-new-grid-exceptions` holds. "that a new exception in the grid be fixed rather than added to `KNOWN`"
- Holds when Lion is run: `new-grid-exception` is `tests-fail`. "A new exception fails the tests of `packages/metrics`"
- Holds when Lion is run: `mutation-not-caught` is `reported-missed`. "a mutation no property catches is reported as `MISSED`"
- Stated, not checked by running Lion: rule `mutation-per-behavior` holds. "so a change brings a mutation and a property for each behavior it adds"
- Stated, not checked by running Lion: rule `bench-twice` holds. "Benchmark times move by a few percent between runs, so `bun run bench` is run twice"
- Stated, not checked by running Lion: `grid-exceptions` is 2. "The grid counted 209 exceptions for 0.5.0 and 2 for 0.6.0"
- Holds when Lion is run: `@lionlang/metrics` exists. "`@lionlang/metrics`, a private package, measures the working tree beside any earlier commit"
- Stated, not checked by running Lion: `core-code-lines` is 7798. "schemas took the code from 6,035 to 7,798 lines"
- Holds when Lion is run: `bun-run-measure` exists. "`bun run measure` counts the code of `@lionlang/core` without its tests"
- Holds when Lion is run: `bun-run-bench` exists. "`bun run bench` times a set of programs, each version in a process of its own"
- Holds when Lion is run: `bench-against-commit-process` is `own-process`. "`bun run bench` times a set of programs, each version in a process of its own"
- Stated, not checked by running Lion: decided `benchmark-process-isolation`: `process-per-version`. "`bun run bench` times a set of programs, each version in a process of its own"
- Holds when Lion is run: `bun-run-mutate` exists. "`bun run mutate` breaks the code in each listed place and checks that a property fails"
- Holds when Lion is run: `bun-run-compare` exists. "`bun run compare` runs the same programs on two commits"
- Holds when Lion is run: `interop-grid` exists. "the exceptions of the interop grid, which runs every kind of expression in every place one can stand and compares each with plain code"

<a id="core-change-measurement"></a>

## core-change-measurement

Now: `every-change`.

- 2026-11-12 `core-change-measurement`: `every-change` over `unmeasured`: "Measure every change to core for its code, its semantics, its speed, and how well its tests catch broken code" (`measure-every-change.json`)

<a id="misspelled-module-names"></a>

## misspelled-module-names

Now: `error`.

- 2026-11-12 `misspelled-module-names`: `error` over `string`: "An unbound `module/name` string that reads as a misspelled name is an `UnboundNameError`, and any other unbound string stays a string" (`fbc25a1`, `misspelled-names-are-errors.json`)

<a id="misspelled-names-are-errors"></a>

### An unbound `module/name` string that reads as a misspelled name is an `UnboundNameError`, and any other unbound string stays a string

Recorded 2026-11-12 in `history/notes/misspelled-names-are-errors.json`.

**Context.** In Lion a string is a name before it is a string: a bound name evaluates to its value, and an unbound one to itself. So a misspelled function quietly became a string. Called, as in `["number/ad", 1, 2]`, it failed as a call of something that is not a function, and in a schema a misspelled predicate such as `"value/intger?"` would be a plain value to equal.

**Decision.** An unbound string of the form `module/name` is an `UnboundNameError` when it can only have been meant as a name: other names of its module are bound, as for `"number/ad"`, or a bound name is a letter or two away, as for `"numbr/add"`. The message suggests the name and says how to write the string: `Nothing is bound to "number/ad". Did you mean "number/add"? To mean the string itself, write ["quote", "number/ad"].` Any other string with a slash, such as `"n/a"` or `"text/plain"`, is still itself, and `["quote", "number/ad"]` is always the string. The error holds the string as `unbound` and the suggestion as `nearest`.

**Consequences.** A program that used such a string as data breaks and must quote it. The error is raised wherever the name is evaluated: in plain code, as a predicate, inside a lambda that a schema or `match` calls, and in a form a rule holds. `UnboundNameError` is a new kind of error, and the docs give it and `InvalidFunctionCallError` an example each. The first version kept the string in the error's `name`, so code that shows `name: message`, as the docs site does, showed `number/plus: Nothing is bound to ...`; the string moved to `unbound` the same day.

**Alternatives considered.**

- Let every unbound string evaluate to itself, as before 0.7.0. A misspelled function would quietly become a string.
- Keep the misspelled string in the error's `name` field. `name` is where every Error says what kind it is, so code that shows `name: message` showed the string in place of the kind.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `misspelled-module-names`: `error`. "An unbound `module/name` string that reads as a misspelled name is an `UnboundNameError`, and any other unbound string stays a string"
- Stated, not checked by running Lion: decided `unbound-name-error-string-field`: `unbound`. "The error holds the string as `unbound` and the suggestion as `nearest`"
- Holds when Lion is run: `unbound-misspelled-module-name` is `error`. "A program that used such a string as data breaks and must quote it"
- Holds when Lion is run: `misspelled-name-as-schema` is `error`. "The error is raised wherever the name is evaluated: in plain code, as a predicate, inside a lambda that a schema or `match` calls, and in a form a rule holds"
- Holds when Lion is run: `misspelled-name-in-match-lambda` is `error`. "The error is raised wherever the name is evaluated: in plain code, as a predicate, inside a lambda that a schema or `match` calls, and in a form a rule holds"
- Holds when Lion is run: `misspelled-name-in-rule-form` is `error`. "The error is raised wherever the name is evaluated: in plain code, as a predicate, inside a lambda that a schema or `match` calls, and in a form a rule holds"
- Holds when Lion is run: `UnboundNameError` exists. "`UnboundNameError` is a new kind of error"
- Holds when Lion is run: `docs-invalid-function-call-error-example` is `own-example`. "the docs give it and `InvalidFunctionCallError` an example each"
- Holds when Lion is run: `docs-unbound-name-error-example` is `own-example`. "the docs give it and `InvalidFunctionCallError` an example each"
- Stated, not checked by running Lion: `UnboundNameError-name-field` is `error-kind`. "the string moved to `unbound` the same day"
- Holds when Lion is run: `docs-site-unbound-name-error-label` is `error-kind`. "The first version kept the string in the error's `name`, so code that shows `name: message`, as the docs site does, showed `number/plus: Nothing is bound to ...`; the string moved to `unbound` the same day"
- Holds when Lion is run: rule `strings-are-references` holds. "An unbound `module/name` string that reads as a misspelled name is an `UnboundNameError`, and any other unbound string stays a string"
- Holds when Lion is run: rule `strings-are-references` holds. "In Lion a string is a name before it is a string: a bound name evaluates to its value, and an unbound one to itself"
- Holds when Lion is run: rule `misspelled-names-are-errors` holds. "An unbound string of the form `module/name` is an `UnboundNameError` when it can only have been meant as a name"
- Holds when Lion is run: `unbound-misspelled-module-name` is `error`. "other names of its module are bound, as for `"number/ad"`"
- Holds when Lion is run: `unbound-misspelled-module-prefix` is `error`. "a bound name is a letter or two away, as for `"numbr/add"`"
- Holds when Lion is run: `unbound-slash-string-not-misspelled` is `string`. "Any other string with a slash, such as `"n/a"` or `"text/plain"`, is still itself"
- Holds when Lion is run: `quoted-misspelled-name` is `string`. "`["quote", "number/ad"]` is always the string"
- Stated, not checked by running Lion: `UnboundNameError-fields` is `unbound-and-nearest`. "The error holds the string as `unbound` and the suggestion as `nearest`"

<a id="relation-call-arguments"></a>

## relation-call-arguments

Now: `schemas`.

- 2026-11-12 `relation-call-arguments`: `schemas` over `column-values`: "A predicate, a relation with one column, a named schema, or a variable that holds one can stand as an argument of a relation call" (`schemas-are-logic.json`)

<a id="schema-checking"></a>

## schema-checking

Now: `one-fitting-rule`.

- 2026-11-12 `schema-checking`: `one-fitting-rule` over `rule-per-place`: "Anything is a schema, and one rule says what fits it" (`schemas-are-logic.json`)

<a id="unbound-name-error-string-field"></a>

## unbound-name-error-string-field

Now: `unbound`.

- 2026-11-12 `unbound-name-error-string-field`: `unbound` over `name`: "The error holds the string as `unbound` and the suggestion as `nearest`" (`misspelled-names-are-errors.json`)

<a id="measure-speed"></a>

## measure-speed

Now: `skip`.

- 2026-11-12 `measure-speed`: `skip`: "No benchmark run, since no core code changed." (`ca92729`, `4c8df1b`)

<a id="docs-example-coverage"></a>

## docs-example-coverage

Now: `build-checked`.

- 2026-11-12 `docs-example-coverage`: `build-checked` over `by-hand`: "The docs build fails when a special form or library function appears in no live example" (`every-feature-in-docs.json`)

<a id="every-feature-in-docs"></a>

### Every feature is used in a docs example with output that was run, and the docs build fails when a special form or library function is in no example

Recorded 2026-11-12 in `history/notes/every-feature-in-docs.json`.

**Context.** The docs site's examples are live: the build runs each one with the real evaluator and writes its result. Nothing made a feature have one, so the docs lagged the code. After schemas, a pass by hand gave each of their features a live example, 26 new ones, and `number/toString` was committed with no docs and reached the website's reference only at its release. When the build first checked, it found eight functions in no example: the four the branch had just added and `func/callback`, `object/get-method-path`, `object/new`, and `value/symbol?`.

**Decision.** Every feature a change adds is used in at least one example in the docs, with output that was run, not typed: a core feature in a live `<lion-example>` of `packages/site-runtime/content/` where a reader would look for it, and a skill's new relation, note field, or script in its `SKILL.md` or `references/`. The docs build fails when a special form or library function appears in no live example, beside its checks for failing examples and broken links. A change also corrects every documented result it makes untrue. AGENTS.md has a section on it and CLAUDE.md a summary.

**Consequences.** A missing example fails the build instead of waiting for someone to notice, so `bun run --cwd packages/site-runtime docs` lists what a change still has to document, and `docs/docs.html` is rebuilt and committed with the change. The eight functions it found have examples in their modules' reference, and "Explain a result" shows how a computed figure was worked out. The build checks only special forms and library functions; a skill's examples rest on the rule alone.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `docs-example-coverage`: `build-checked`. "The docs build fails when a special form or library function appears in no live example"
- Stated, not checked by running Lion: `docs-examples-added` is 26. "a pass by hand gave each of their features a live example, 26 new ones"
- Holds when Lion is run: rule `every-feature-in-docs` holds. "Every feature is used in a docs example with output that was run, and the docs build fails when a special form or library function is in no example"
- Holds when Lion is run: rule `live-examples-run-real-core` holds. "the build runs each one with the real evaluator and writes its result"
- Stated, not checked by running Lion: rule `correct-untrue-docs` holds. "A change also corrects every documented result it makes untrue."
- Stated, not checked by running Lion: rule `skill-features-in-docs` holds. "a skill's new relation, note field, or script in its `SKILL.md` or `references/`"
- Stated, not checked by running Lion: `docs-coverage-check` exists. "The docs build fails when a special form or library function appears in no live example"
- Holds when Lion is run: `docs-build-function-without-example` is `fails`. "A missing example fails the build instead of waiting for someone to notice"
- Holds when Lion is run: `docs-functions-without-example` is `none`. "The eight functions it found have examples in their modules' reference"
- Holds when Lion is run: `docs-build-skill-example-check` is `none`. "The build checks only special forms and library functions; a skill's examples rest on the rule alone."

<a id="toc-section-reached"></a>

## toc-section-reached

Now: `where-link-puts-heading`.

- 2026-11-13 `toc-section-reached`: `where-link-puts-heading` over `fixed-140-px`: ""On this page" marks the section a link was followed to. For every one of the page's 273 section links it used to mark the section before, or none for a document's first section: a link puts a heading 168 pixels below the top of the window, the page's scroll padding and the heading's scroll margin together, and a heading counted as reached only above 140. A section now counts as reached where a link puts its heading, read from the stylesheet. At the end of a page the last section is the one being read, where its heading could never get high enough to be marked, as in 29 of the 39 documents in a window 800 pixels tall. A section a link was followed to stays marked for as long as the page stays where the link left it, also when the page is too short to bring its heading up." (`2026-11-13-lionlang-dev.json`, `faed4c4`)

<a id="arity-checks"></a>

## arity-checks

Now: `one-takes-function`.

- 2026-11-13 `arity-checks`: `one-takes-function` over `separate-checks`: "One function, `takes`, carries the rule for library functions, relations, schemas, aggregates, and graph algorithms" (`356e74a`, `arity-rule.json`)

<a id="measure-unchanged-core"></a>

## measure-unchanged-core

Now: `skip`.

- 2026-11-13 `measure-unchanged-core`: `skip`: "@lionlang/core is unchanged, so measure and bench were not run." (`284f00f`)

<a id="research-corroboration-basis"></a>

## research-corroboration-basis

Now: `first-hand-publishers`.

- 2026-11-13 `research-corroboration-basis`: `first-hand-publishers` over `distinct-sources`: "Only a publisher who gives an answer first-hand, in a claim credited to nobody else, counts." (`284f00f`, `research-counts-publishers.json`)

<a id="research-counts-publishers"></a>

### The research skill counts the publishers who give an answer first-hand, not the sources that state it

Recorded 2026-11-13 in `history/notes/research-counts-publishers.json`.

**Context.** The research skill's core program says how well each answer is backed. Its first version followed each claim to the source it was credited to and counted distinct sources. A trial run on the Microsoft 365 outage of 12 November 2026, with 19 sources and 175 claims, called 15 answers corroborated, and 8 of them were not. Two channels of one company counted as two origins in three of them, two articles from one newspaper in one, and in four an origin was a source that was only credited, either unread or saying something else.

**Decision.** Only a publisher who gives an answer first-hand, in a claim credited to nobody else, counts. Every source records its `publisher`, written the same way for each channel that publisher speaks through, so a company's press release, status page, and filing are one voice, and a source that relays another adds nothing. `backing` lists the publishers behind each answer, `corroborated` the answers two or more publishers give first-hand, `single_origin` those that rest on one publisher's word, and `secondhand` those every source credits to someone else.

**Consequences.** On the trial's evidence the new core calls 7 answers corroborated, the 7 the trial's agent reached with stricter rules of its own, and reports 4 misquotes and 26 answers known only second-hand. The rule is strict on purpose: a statement repeated by ten outlets is still one statement. A person quoted by an outlet is a source of their own, credited by the outlet, so a spokesperson quoted in three papers does not read as three voices. Properties check the core against a plain model of provenance for any sources, publishers, claims, and attributions.

**Alternatives considered.**

- Count the distinct sources an answer can be followed back to, as the skill's first version did. On the trial's model it called 15 answers corroborated, and 8 of them had no two publishers behind them first-hand.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `research-corroboration-basis`: `first-hand-publishers`. "Only a publisher who gives an answer first-hand, in a claim credited to nobody else, counts."
- Stated, not checked by running Lion: `research-corroborated` exists. "`corroborated` the answers two or more publishers give first-hand"
- Holds when Lion is run: `research-answer-two-first-hand-publishers` is `corroborated`. "`corroborated` the answers two or more publishers give first-hand"
- Stated, not checked by running Lion: `research-single-origin` exists. "`single_origin` those that rest on one publisher's word"
- Holds when Lion is run: `research-answer-one-first-hand-publisher` is `single-origin`. "`single_origin` those that rest on one publisher's word"
- Stated, not checked by running Lion: `research-secondhand` exists. "`secondhand` those every source credits to someone else"
- Holds when Lion is run: `research-answer-only-credited-to-others` is `second-hand`. "`secondhand` those every source credits to someone else"
- Holds when Lion is run: `research-core-provenance-tested` is `by-property`. "Properties check the core against a plain model of provenance for any sources, publishers, claims, and attributions."
- Stated, not checked by running Lion: `research-trial-sources` is 19. "with 19 sources and 175 claims"
- Stated, not checked by running Lion: `research-trial-claims` is 175. "with 19 sources and 175 claims"
- Stated, not checked by running Lion: `research-trial-false-corroborations` is 8. "called 15 answers corroborated, and 8 of them were not"
- Holds when Lion is run: rule `research-counts-publishers` holds. "The research skill counts the publishers who give an answer first-hand, not the sources that state it"
- Stated, not checked by running Lion: `research-trial-corroborated-answers` is 7. "On the trial's evidence the new core calls 7 answers corroborated"
- Stated, not checked by running Lion: `research-trial-misquotes` is 4. "reports 4 misquotes and 26 answers known only second-hand"
- Stated, not checked by running Lion: `research-trial-second-hand-answers` is 26. "reports 4 misquotes and 26 answers known only second-hand"
- Stated, not checked by running Lion: rule `research-counts-sources` is withdrawn. "Its first version followed each claim to the source it was credited to and counted distinct sources."
- Stated, not checked by running Lion: `research-source-publisher` exists. "Every source records its `publisher`, written the same way for each channel that publisher speaks through"
- Holds when Lion is run: `research-channels-of-one-publisher` is `one-voice`. "so a company's press release, status page, and filing are one voice"
- Holds when Lion is run: `research-answer-relayed-from-one-press-release` is `one-publisher`. "a source that relays another adds nothing"
- Holds when Lion is run: `research-statement-repeated-by-outlets` is `one-statement`. "a statement repeated by ten outlets is still one statement"
- Holds when Lion is run: `research-spokesperson-quoted-in-several-papers` is `one-voice`. "so a spokesperson quoted in three papers does not read as three voices"
- Stated, not checked by running Lion: `research-backing` exists. "`backing` lists the publishers behind each answer"

<a id="record-key-check"></a>

## record-key-check

Now: `any-json-key-but-proto`.

- 2026-11-13 `record-key-check`: `any-json-key-but-proto` over `non-empty-key`: "the record schema's key check required at least one character, and a key that fails it is left out." (`a923daf`)

<a id="text-built-on-lion"></a>

## text-built-on-lion

Now: `lion-expressions`.

- 2026-11-13 `text-built-on-lion`: `lion-expressions` over `typed-text`, `placeholders`: "Text built on Lion is computed by Lion expressions, not filled into a template" (`lion-computes-page-text.json`)

<a id="lion-computes-page-text"></a>

### Text built on Lion is computed by Lion expressions, not filled into a template, and a helper any program would want goes into the standard library

Recorded 2026-11-13 in `history/notes/lion-computes-page-text.json`.

**Context.** The research skill's page plan held the words a reader sees as text the agent typed: the summary and each answer were strings, a figure was a typed `value` or a query, and a lookup's query held `"$source"` where the reader's choice was put in. A sentence with a number in it that no expression produced is a claim the model cannot check, and it stays on the page when the model changes. Writing the words in Lion instead needed functions the standard library lacked, such as joining a list into a sentence and writing a number with separators.

**Decision.** When something built on Lion needs a value, a condition, or text, it is a Lion expression that is evaluated, never a second, smaller language such as a template with slots or a placeholder that gets substituted. The length of Lion JSON is not counted as a cost, and a helper any Lion programmer would want goes into the standard library with its properties. In the research skill, the plan's summary, answers, notes, and figures are Lion expressions evaluated against the model when the page opens, a `cond` on `disputed` or `corroborated` picks the sentence, and a lookup is a Lion function called with what the reader chose. Core 0.9.0 adds `string/join`, `string/split`, `string/padStart`, `string/padEnd`, and a separator for `number/toString`, and `assets/words.json` builds the skill's wording functions from them.

**Consequences.** A page's words follow the model, and the build lists any figure typed into the plan and any typed text that holds a digit. Plans are longer, and are written in full, since nobody reads them. `page-check.json` runs every text of the plan, so its output is the page's wording to read before the reader sees it. The skill needs `@lionlang/cli` 0.8.0, the release that bundles core 0.9.0. Core gained four library functions, from 94 to 98, and 36 code lines.

**Alternatives considered.**

- Typed text in the plan, with a literal `value` or a `query` for each figure, as the skill's first page had. A finding typed into the plan is a claim the model cannot check, and it stays on the page when the model changes.
- A placeholder such as `"$source"` in a lookup's query, where the reader's choice is substituted. It is a second, smaller language beside Lion. A lookup is a Lion function instead, called with each choice as data.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `text-built-on-lion`: `lion-expressions`. "Text built on Lion is computed by Lion expressions, not filled into a template"
- Holds when Lion is run: `string/padStart` exists. "Core 0.9.0 adds `string/join`, `string/split`, `string/padStart`, `string/padEnd`, and a separator for `number/toString`"
- Holds when Lion is run: `string/padEnd` exists. "Core 0.9.0 adds `string/join`, `string/split`, `string/padStart`, `string/padEnd`, and a separator for `number/toString`"
- Holds when Lion is run: `number-to-string-group-separator` is `grouped`. "Core 0.9.0 adds `string/join`, `string/split`, `string/padStart`, `string/padEnd`, and a separator for `number/toString`"
- Holds when Lion is run: `research-words-json` exists. "`assets/words.json` builds the skill's wording functions from them"
- Holds when Lion is run: `research-plan-typed-figure` is `listed`. "the build lists any figure typed into the plan and any typed text that holds a digit"
- Stated, not checked by running Lion: `research-page-check-json` exists. "`page-check.json` runs every text of the plan"
- Stated, not checked by running Lion: `cli-0-8-0-bundled-core` is `core-0-9-0`. "The skill needs `@lionlang/cli` 0.8.0, the release that bundles core 0.9.0"
- Stated, not checked by running Lion: `library-functions` is 98. "Core gained four library functions, from 94 to 98"
- Stated, not checked by running Lion: rule `lion-computes-page-text` holds. "When something built on Lion needs a value, a condition, or text, it is a Lion expression that is evaluated, never a second, smaller language such as a template with slots or a placeholder that gets substituted"
- Stated, not checked by running Lion: rule `json-length-not-a-cost` holds. "The length of Lion JSON is not counted as a cost"
- Stated, not checked by running Lion: rule `extend-stdlib` holds. "a helper any Lion programmer would want goes into the standard library with its properties"
- Stated, not checked by running Lion: rule `research-plan-states-no-facts` holds. "In the research skill, the plan's summary, answers, notes, and figures are Lion expressions evaluated against the model when the page opens"
- Holds when Lion is run: `research-lookup` is `lion-function`. "a lookup is a Lion function called with what the reader chose"
- Stated, not checked by running Lion: `research-lookup-placeholder` is removed. "A lookup is a Lion function instead, called with each choice as data"
- Holds when Lion is run: `string/join` exists. "Core 0.9.0 adds `string/join`, `string/split`, `string/padStart`, `string/padEnd`, and a separator for `number/toString`"
- Holds when Lion is run: `string/split` exists. "Core 0.9.0 adds `string/join`, `string/split`, `string/padStart`, `string/padEnd`, and a separator for `number/toString`"

<a id="reasoning-belief-judging"></a>

## reasoning-belief-judging

Now: `from-formed-version`.

- 2026-11-13 `reasoning-belief-judging`: `from-formed-version` over `present-only`: "A belief is contradicted, borne out, or untested by the evidence of that version and every later one" (`beliefs-judged-from-their-version.json`)

<a id="beliefs-judged-from-their-version"></a>

### A belief is judged by the evidence of every version from the one it was formed in on, and an explanation by the versions where its problem shows

Recorded 2026-11-13 in `history/notes/beliefs-judged-from-their-version.json`.

**Context.** In the reasoning skill each observation speaks for the versions of the project in which the files it depends on hold what they held when it was seen, so the model must say which versions judge a belief. In the skill's first trial, beliefs that explain no problem were judged only against the present, and a belief the agent had disproved on the old code showed as holding again after the fix. An explanation of a bug judged against the present has the opposite fault: once the bug is fixed, the fixed code counts against it.

**Decision.** `record.mjs` stamps each belief with the version it was formed in. A belief is contradicted, borne out, or untested by the evidence of that version and every later one, and once contradicted it stays contradicted, even after the files change again. A belief that explains a problem is judged only in the versions where the problem shows. What a fix will do is a belief of its own, recorded after the change.

**Consequences.** An assumption such as "nothing else calls `total`" is caught by the edit that adds a caller, and a belief disproved before a fix does not come back after it. A fix does not count against the explanation of its bug, so `settled` can name the explanation left when all its predictions are borne out. A prediction about the fixed code inside the explanation could never be checked there, so the problem was never settled, which is why the skill now says to record it separately. Rebuilt with the new core, the trial's own model marks the belief it had disproved as violated.

**Alternatives considered.**

- Judge a belief that explains no problem against the present only, as the skill's first version did. A belief the agent had disproved on the old code showed as holding again after the fix.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `reasoning-belief-judging`: `from-formed-version`. "A belief is contradicted, borne out, or untested by the evidence of that version and every later one"
- Stated, not checked by running Lion: `reasoning-settled` exists. "so `settled` can name the explanation left when all its predictions are borne out"
- Holds when Lion is run: rule `beliefs-judged-from-their-version` holds. "A belief is judged by the evidence of every version from the one it was formed in on, and an explanation by the versions where its problem shows"
- Stated, not checked by running Lion: rule `beliefs-judged-in-present` is withdrawn. "Judge a belief that explains no problem against the present only, as the skill's first version did"
- Holds when Lion is run: `reasoning-non-explaining-belief-judged` is `from-formed-version`. "A belief is contradicted, borne out, or untested by the evidence of that version and every later one"
- Holds when Lion is run: `reasoning-belief-contradicted-in-earlier-version` is `contradicted`. "once contradicted it stays contradicted, even after the files change again"
- Holds when Lion is run: `reasoning-explaining-belief-judged` is `where-problem-shows`. "A belief that explains a problem is judged only in the versions where the problem shows."
- Holds when Lion is run: `reasoning-explanation-after-fix` is `not-contradicted`. "A fix does not count against the explanation of its bug"
- Holds when Lion is run: `reasoning-fix-prediction` is `own-belief`. "What a fix will do is a belief of its own, recorded after the change."
- Holds when Lion is run: `reasoning-record-mjs` exists. "`record.mjs` stamps each belief with the version it was formed in."

<a id="skill-lion-runtime"></a>

## skill-lion-runtime

Now: `published-cli`.

- 2026-11-13 `skill-lion-runtime`: `published-cli` over `project-copy`: "The scripts of both skills run the published Lion CLI through `bunx`, or `npx` without bun, and never a copy of Lion in the project, so changing Lion itself never changes the checker." (`skills-use-published-cli.json`)

<a id="skills-use-published-cli"></a>

### The skills' scripts run the published `@lionlang/cli`, never the copy of Lion in the project

Recorded 2026-11-13 in `history/notes/skills-use-published-cli.json`.

**Context.** The reasoning skill keeps an agent's checked working memory while it works on a project, and Lion itself is one such project: the skill's first trial fixed a bug in Lion's own loading order. A checker that ran the project's copy of Lion would change, or break, with the code under work. The research skill's script `replay.mjs` already ran `bunx @lionlang/cli`, with no way to name another command.

**Decision.** The scripts of both skills run the published Lion CLI through `bunx`, or `npx` without bun, and never a copy of Lion in the project, so changing Lion itself never changes the checker. `LION_CLI` names another command, such as `bun ~/lion/packages/cli/dist/bin.mjs`, for a run that needs a CLI not yet released. The research skill's `replay.mjs` and its eval's `grade.mjs` read `LION_CLI` as the reasoning skill's scripts do.

**Consequences.** A skill can use a library function only once a release has it: the release notes of core 0.9.0 and 0.10.0 say the research skill needs them, and the skill names the CLI version it needs. The first run needs network access, and `bunx` keeps running whatever version it fetched first, so the research skill asks for the newest once before anything else.

**Alternatives considered.**

- Run the copy of Lion in the project being worked on. A project's own copy of Lion, even a broken one, would change the checker, and Lion itself is a project the skills are used on.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `skill-lion-runtime`: `published-cli`. "The scripts of both skills run the published Lion CLI through `bunx`, or `npx` without bun, and never a copy of Lion in the project, so changing Lion itself never changes the checker."
- Holds when Lion is run: rule `skills-use-published-cli` holds. "The skills' scripts run the published `@lionlang/cli`, never the copy of Lion in the project"
- Holds when Lion is run: `skill-script-lion-command` is `published-cli`. "The scripts of both skills run the published Lion CLI through `bunx`, or `npx` without bun"
- Holds when Lion is run: `LION_CLI` exists. "`LION_CLI` names another command, such as `bun ~/lion/packages/cli/dist/bin.mjs`, for a run that needs a CLI not yet released."
- Holds when Lion is run: `research-replay-lion-command` is `lion-cli-env`. "The research skill's `replay.mjs` and its eval's `grade.mjs` read `LION_CLI` as the reasoning skill's scripts do."
- Holds when Lion is run: `research-grade-lion-command` is `lion-cli-env`. "The research skill's `replay.mjs` and its eval's `grade.mjs` read `LION_CLI` as the reasoning skill's scripts do."
- Stated, not checked by running Lion: `skill-library-function-before-release` is `unavailable`. "A skill can use a library function only once a release has it"
- Holds when Lion is run: `research-skill-cli-version-first` is `asks-newest`. "so the research skill asks for the newest once before anything else"

<a id="reasoning-ambiguous-question"></a>

## reasoning-ambiguous-question

Now: `ask-user`.

- 2026-11-13 `reasoning-ambiguous-question`: `ask-user` over `pick-one`: "the agent asks the reader which they mean and records the answer in their words as `decided`" (`52600b2`, `user-decides-ambiguity.json`)

<a id="user-decides-ambiguity"></a>

### A question only the user may settle is asked, not answered by the agent, and an answer from anyone else is listed as presumed

Recorded 2026-11-13 in `history/notes/user-decides-ambiguity.json`.

**Context.** A word in a task can mean two things: revenue as reported or excluding fuel surcharges, a fiscal or a calendar year, the development build or the release build. An agent that picks one and carries on breaks everything built on that choice, and nothing it observes later can contradict a choice, so the mistake never shows as a contradiction. Kepler's agents stop and ask when a word in the task means two things.

**Decision.** In the research skill, the frame declares as a `reading` each key of a question that picks one sense of a word. The core lists in `ambiguous` the questions sources answer in more than one sense, the agent asks the reader which they mean and records the answer in their words as `decided`, and rules that reach a question through `meant` follow it. In the reasoning skill, notes list under `ask` the questions only the user, or the source `of` names, may settle; the core lists in `undecided` those not yet answered, and in `presumed` every answer from anyone else, such as the agent, a file, or a doc. The user's decision holds in every version, since it is about what they want and not about the files.

**Consequences.** A choice made for the user is listed rather than hidden, and the reasoning skill's standing checks ask both `undecided` and `presumed`. Until the reader chooses, research rules use every sense: the Tarnwell example's margin is 26.4% on revenue as reported and 22.5% excluding fuel surcharges, and one choice leaves one margin. If the agent cannot ask, it says that the answer depends on the choice and gives each sense. The research page leads its trust view with what needs the reader's decision.

**Alternatives considered.**

- The agent picks the sense that seems most natural and carries on. One wrong reading early breaks everything built on it, and nothing observed later can contradict a choice.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `reasoning-ambiguous-question`: `ask-user`. "the agent asks the reader which they mean and records the answer in their words as `decided`"
- Holds when Lion is run: `research-page-trust-view-first` is `reader-decisions`. "The research page leads its trust view with what needs the reader's decision."
- Stated, not checked by running Lion: `research-reading` exists. "the frame declares as a `reading` each key of a question that picks one sense of a word"
- Stated, not checked by running Lion: `research-ambiguous` exists. "The core lists in `ambiguous` the questions sources answer in more than one sense"
- Stated, not checked by running Lion: `research-decided` exists. "records the answer in their words as `decided`"
- Stated, not checked by running Lion: `research-meant` exists. "rules that reach a question through `meant` follow it"
- Stated, not checked by running Lion: `reasoning-notes-ask` exists. "notes list under `ask` the questions only the user, or the source `of` names, may settle"
- Stated, not checked by running Lion: `reasoning-undecided` exists. "the core lists in `undecided` those not yet answered"
- Stated, not checked by running Lion: `reasoning-presumed` exists. "in `presumed` every answer from anyone else"
- Holds when Lion is run: rule `user-decides-ambiguity` holds. "A question only the user may settle is asked, not answered by the agent, and an answer from anyone else is listed as presumed"
- Holds when Lion is run: `research-ambiguous-reading` is `asked`. "the agent asks the reader which they mean"
- Holds when Lion is run: `reasoning-asked-question-unanswered` is `undecided`. "the core lists in `undecided` those not yet answered"
- Holds when Lion is run: `reasoning-asked-question-answered-by-other` is `presumed`. "in `presumed` every answer from anyone else, such as the agent, a file, or a doc"
- Holds when Lion is run: `reasoning-user-decision-after-file-change` is `not-stale`. "The user's decision holds in every version, since it is about what they want and not about the files."
- Holds when Lion is run: `research-ambiguous-question-before-choice` is `every-sense`. "Until the reader chooses, research rules use every sense"
- Holds when Lion is run: `research-ambiguity-agent-cannot-ask` is `gives-each-sense`. "If the agent cannot ask, it says that the answer depends on the choice and gives each sense."
- Holds when Lion is run: `reasoning-standing-checks-ambiguity` is `ask-undecided-and-presumed`. "the reasoning skill's standing checks ask both `undecided` and `presumed`"

<a id="research-figure-recording"></a>

## research-figure-recording

Now: `as-written`.

- 2026-11-13 `research-figure-recording`: `as-written` over `converted-to-frame-unit`: "A figure is recorded as the source writes it, in a shape whose key names that unit" (`engine-computes-model-interprets.json`)

<a id="engine-computes-model-interprets"></a>

### The agent copies a figure as its source writes it and the model computes the rest, so every number in a claim must be written in its quote

Recorded 2026-11-13 in `history/notes/engine-computes-model-interprets.json`.

**Context.** The research skill already asked that every figure in a report come from a query, but nothing checked that the numbers in a claim are the ones its quote writes. An agent that converts "$1.2 billion" to 1,200 million as it reads, or mistypes a number, leaves a figure no quote shows, and nothing noticed. The change follows what Kepler learned building verifiable AI for finance: the agent interprets, the engine computes and keeps provenance, and every number traces to the words and line item it came from.

**Decision.** A figure is recorded as the source writes it, in a shape whose key names that unit, such as `{"usd_bn": 1.2}` for "$1.2 billion", and an `answer` rule converts it. The core reads the numbers written in each quote with `string/numbers`, and `unquoted` lists every number at the top of a claim's `says` that its quote does not write; a number taken from where the quote stands, such as a year in a heading, goes in a field the frame declares as `context`. Ratios, margins, and totals are computed by rules, and the page shows a computed figure's evidence "Worked out as" its arithmetic. Core 0.10.0 adds `number/fromString` and `string/numbers` for this.

**Consequences.** A slip in copying or converting shows up at once in `unquoted`, and the report says which figures are not written in their quote. A rounded figure, such as "near $0.41 billion", is a question of its own and never disputes the exact one. The research skill needs `@lionlang/cli` 0.9.0, the release that bundles core 0.10.0. A frozen-corpus eval, `verifies-company-figures`, grades a run by stage, among them whether figures were copied as written and whether the model, not the agent, worked out the margin.

**Alternatives considered.**

- Convert a figure to the frame's unit while recording it, as `{"usd_m": 1200}` for "$1.2 billion". No quote writes the converted number, so a slip in converting could not be told from a correct figure. Converting is a job for the model.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `research-figure-recording`: `as-written`. "A figure is recorded as the source writes it, in a shape whose key names that unit"
- Holds when Lion is run: `research-skill-core-requirement` is `core-0-10-0`. "The research skill needs `@lionlang/cli` 0.9.0, the release that bundles core 0.10.0."
- Stated, not checked by running Lion: `cli-0-9-0-bundled-core` is `core-0-10-0`. "The research skill needs `@lionlang/cli` 0.9.0, the release that bundles core 0.10.0."
- Holds when Lion is run: `verifies-company-figures` exists. "A frozen-corpus eval, `verifies-company-figures`, grades a run by stage"
- Holds when Lion is run: rule `engine-computes-model-interprets` holds. "The agent copies a figure as its source writes it and the model computes the rest, so every number in a claim must be written in its quote"
- Stated, not checked by running Lion: `research-unquoted` exists. "`unquoted` lists every number at the top of a claim's `says` that its quote does not write"
- Holds when Lion is run: `research-claim-number-not-in-quote` is `listed`. "`unquoted` lists every number at the top of a claim's `says` that its quote does not write"
- Holds when Lion is run: `research-number-in-context-field` is `not-listed`. "a number taken from where the quote stands, such as a year in a heading, goes in a field the frame declares as `context`"
- Holds when Lion is run: `research-computed-figure-evidence` is `worked-out-as`. "the page shows a computed figure's evidence "Worked out as" its arithmetic"
- Holds when Lion is run: `number/fromString` exists. "Core 0.10.0 adds `number/fromString` and `string/numbers` for this."
- Holds when Lion is run: `string/numbers` exists. "Core 0.10.0 adds `number/fromString` and `string/numbers` for this."
- Holds when Lion is run: `research-rounded-figure` is `own-question`. "A rounded figure, such as "near $0.41 billion", is a question of its own and never disputes the exact one."

<a id="why-premises"></a>

## why-premises

Now: `every-goal`.

- 2026-11-13 `why-premises`: `every-goal` over `relation-goals-and-filters`: "One rule replaces the case that left `=` and `in` out." (`2026-11-13-core-0.10.0.json`, `41477b1`, `why-shows-every-goal.json`)

<a id="why-shows-every-goal"></a>

### `why` shows every goal of a rule's body as it held, `=` and `in` among them

Recorded 2026-11-13 in `history/notes/why-shows-every-goal.json`.

**Context.** `why` explained a derived fact by the rows its relation goals matched and the tests that held, but it left out `=` and `in`. A goal that computed a value, such as `["=", "?ratio", ["number/divide", "?a", "?b"]]`, did not show, so a figure a rule worked out had no arithmetic in its explanation. The research skill needed every computed figure to trace to the line items it came from.

**Decision.** Under `because`, `why` shows each row a relation goal matched, explained in turn, a `not` as `absent`, and every other goal as `check`, with the answer's values in place of its variables. So `["=", "?ratio", ["number/divide", "?a", "?b"]]` shows as `{"check": ["=", 0.25, ["number/divide", 1, 4]]}`. One rule replaces the case that left `=` and `in` out.

**Consequences.** Each check, evaluated as it stands, is `true`, so anyone can work the arithmetic again. The research page shows a computed figure's evidence "Worked out as" its arithmetic, and the docs' "Explain a result" shows how a computed figure was worked out.

**Alternatives considered.**

- Leave `=` and `in` out of `why`, as before 0.10.0. A figure a rule computed showed the rows it rested on but not the arithmetic that made it.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `why-premises`: `every-goal`. "One rule replaces the case that left `=` and `in` out."
- Holds when Lion is run: rule `why-shows-every-goal` holds. "`why` shows every goal of a rule's body as it held, `=` and `in` among them"
- Holds when Lion is run: `why-in-goal` is `shown`. "`why` shows every goal of a rule's body as it held, `=` and `in` among them"
- Holds when Lion is run: `why-equals-goal` is `shown`. "So `["=", "?ratio", ["number/divide", "?a", "?b"]]` shows as `{"check": ["=", 0.25, ["number/divide", 1, 4]]}`."
- Holds when Lion is run: `why-not-goal` is `absent`. "a `not` as `absent`"
- Holds when Lion is run: `why-derived-fact` is `explanation-tree`. "Under `because`, `why` shows each row a relation goal matched, explained in turn"
- Holds when Lion is run: `why-check-variables` is `answer-values`. "with the answer's values in place of its variables"
- Holds when Lion is run: `why-check-evaluated` is `true`. "Each check, evaluated as it stands, is `true`, so anyone can work the arithmetic again."
- Holds when Lion is run: `research-page-computed-figure` is `worked-out-as-arithmetic`. "The research page shows a computed figure's evidence "Worked out as" its arithmetic"

<a id="chase-strategy"></a>

## chase-strategy

Now: `restricted-datalog-first-parallel`.

- 2026-11-13 `chase-strategy`: `restricted-datalog-first-parallel`: "`exists` in a rule head says the head holds for values nobody has given, and the rule invents them: `["rule", ["exists", ["?m"], ["mother", "?c", "?m"]], ["person", "?c"]]` gives every person a mother. A rule invents only for an answer whose head does not hold already, so with `["mother", "ada", "eve"]` it invents nothing for ada. Rules that invent wait until every rule that invents nothing has finished; then every rule that invents, and whose head does not hold, invents, all at once; the other rules run on what was invented; and so on until nothing more is invented. So the result does not depend on the order rules or facts were added in. A rule that invents cannot aggregate: `... both aggregates and lists variables in "exists". A rule that invents values cannot aggregate.`" (`786fdc0`, `existential-rules.json`)

<a id="termination-check-scope"></a>

## termination-check-scope

Now: `recursive-rules-only`.

- 2026-11-13 `termination-check-scope`: `recursive-rules-only` over `every-rule`: "the check now follows only rules that recurse, and isForm no longer allocates a list per call, which brought it back to main's time." (`786fdc0`)

<a id="dependency-graph-recompute"></a>

## dependency-graph-recompute

Now: `only-with-equality-rule`.

- 2026-11-14 `dependency-graph-recompute`: `only-with-equality-rule` over `every-rule-form`: "A first version recomputed the dependency graph for every rule form, which made "300 rules added one form at a time" 0.86x; it now does so only when the program has an equality rule, and is at 1.01x." (`b030d8a`)

<a id="equality-generating-dependencies"></a>

## equality-generating-dependencies

Now: `equality-rule-head`.

- 2026-11-14 `equality-generating-dependencies`: `equality-rule-head` over `keys-only`: "Keys were the only equality Lion had; this gives the general form, built from what Lion already has rather than beside it:" (`b030d8a`)

<a id="equality-rule-placement"></a>

## equality-rule-placement

Now: `group-that-invents-what-it-meets`.

- 2026-11-14 `equality-rule-placement`: `prefer-inventing-group`: "It runs with a relation its body reads that rules derive, one no other of them depends on, preferring one whose rules invent, so everything else it reads is complete first; its body cannot ask a question about that group." (`b030d8a`)
- 2026-11-14 `equality-rule-placement`: `group-that-invents-what-it-meets` over `prefer-inventing-group`, was `prefer-inventing-group`: "`equalityHome` loses its "prefer a group that invents" rule: an equality rule runs with the group that invents what it can meet, and with none it only holds as its invariant." (`1d5800a`)

<a id="goal-directed-sharing"></a>

## goal-directed-sharing

Now: `share-full-relations`.

- 2026-11-14 `goal-directed-sharing`: `share-full-relations` over `full-evaluation-workaround`, `growing-model`, `copy-for-lookup-arguments-only`: "any other goal reads the relation itself, which the database derives once and keeps for every later query" (`goal-directed-shares-full-relations.json`)

<a id="goal-directed-shares-full-relations"></a>

### Goal-directed queries share what is derived in full, and a relation is derived when a goal first reads it

Recorded 2026-11-14 in `history/notes/goal-directed-shares-full-relations.json`.

**Context.** A goal-directed query rewrote the rules with magic sets into a model of its own, and every rule-defined goal it reached became a copy for the arguments it knew, even a goal that knew none, whose copy holds every row of the relation. Nothing was shared between queries, so a page that asks a model many different questions derived the same relations once per question. A copy also always led with the guard that holds the values asked about, so when a rule could only test a known value, inside a record pattern or a `schema/open`, it scanned its relation once for each value asked about: on the research model of Lion's own development, one copy took 2 seconds where deriving the whole relation took 15 milliseconds. The page's 37 questions took 36.6 seconds goal-directed and 0.12 seconds in full, so the page and the research build switched to full evaluation, and every host with such a model would have had to know to do the same.

**Decision.** A relation goal gets a copy only when it knows an argument and the database has not derived the relation in full; any other goal reads the relation itself, which the database derives once and keeps for every later query. A copy's guard leads only when a relation goal of the rule can look rows up by what it binds, a variable that stands whole as an argument or a record or list made of such; otherwise the guard is a test where the rule's own plan has bound what it holds, so a copy never does more than the rule. In both strategies a relation is derived the first time a goal reads it with an answer to extend, rather than before the rules that read it run, and a goal-directed query's rewritten bodies are kept with the model they run on.

**Consequences.** Goal-directed evaluation is the default that works on large, rule-heavy models: the research page's questions take 0.11 seconds, as full evaluation takes, and a question asked on a database that has derived nothing yet costs at most about what full evaluation costs, and often far less, since it derives only what its answers reach. A query may now derive a whole relation where it used to derive a copy of it, when it knows nothing about it; the database keeps that relation, so the cost is paid once. Neither strategy fails on a relation that no answer reaches, as goal-directed queries already did not fail on rows they never derive; a program that failed on such a relation now answers. What the database has derived for earlier queries still never changes an answer.

**Alternatives considered.**

- Keep full evaluation in the research page and build, as a workaround. Every host would have to learn that the default is unusable on its model, and a single question on a model nobody has asked yet is faster goal-directed, since it derives only what it reaches.
- One goal-directed model per database that grows as queries add demand. It needs groups of relations that already finished to run again when new demand arrives, which is more machinery than sharing what is derived in full, and on these workloads sharing already makes goal-directed as fast as full evaluation.
- Give a relation a copy only for arguments its rules can look rows up by, and derive it in full otherwise. A known argument that a rule can only test still keeps a join from being built in full: with `["pair", "?x", "?y"]` defined by `in` over two ranges, asking about one `?x` gives one row per `?y`, where deriving `pair` in full gives the whole cross product.
- Always lead a copy with its guard, as the textbook rewrite does. It assumes every known value narrows a lookup. In Lion a known value can sit inside a pattern or a schema, where it only tests rows, and then leading scans the relation once per value asked about, without bound.

**What it asserts, checked.**

- Stated, not checked by running Lion: rule `goal-directed-shares-full-relations` holds. "A relation goal gets a copy only when it knows an argument and the database has not derived the relation in full; any other goal reads the relation itself, which the database derives once and keeps for every later query"
- Stated, not checked by running Lion: `research-page-goal-directed-seconds` is 0.11. "the research page's questions take 0.11 seconds, as full evaluation takes"
- Holds when Lion is run: rule `relations-derived-when-read` holds. "In both strategies a relation is derived the first time a goal reads it with an answer to extend"
- Stated, not checked by running Lion: decided `goal-directed-sharing`: `share-full-relations`. "any other goal reads the relation itself, which the database derives once and keeps for every later query"
- Stated, not checked by running Lion: decided `magic-guard-placement`: `lead-when-lookup`. "A copy's guard leads only when a relation goal of the rule can look rows up by what it binds"
- Holds when Lion is run: `relation-no-answer-reaches` is `not-derived`. "Neither strategy fails on a relation that no answer reaches"
- Holds when Lion is run: `goal-directed-goal-without-known-argument` is `reads-full-relation`. "A query may now derive a whole relation where it used to derive a copy of it, when it knows nothing about it"
- Holds when Lion is run: `derived-rows-present-vs-absent-answers` is `same`. "What the database has derived for earlier queries still never changes an answer."
- Stated, not checked by running Lion: `research-page-goal-directed-seconds-before-fix` is 36.6. "The page's 37 questions took 36.6 seconds goal-directed and 0.12 seconds in full"
- Stated, not checked by running Lion: `research-page-full-evaluation-seconds` is 0.12. "The page's 37 questions took 36.6 seconds goal-directed and 0.12 seconds in full"

<a id="magic-guard-placement"></a>

## magic-guard-placement

Now: `lead-when-lookup`.

- 2026-11-14 `magic-guard-placement`: `lead-when-lookup` over `always-lead`: "A copy's guard leads only when a relation goal of the rule can look rows up by what it binds" (`goal-directed-shares-full-relations.json`)

<a id="change-release-placement"></a>

## change-release-placement

Now: `ancestry`.

- 2026-11-14 `change-release-placement`: `ancestry` over `written-release`: "so nobody writes down which release a change is in" (`project-record-in-lion.json`)

<a id="project-record-in-lion"></a>

### Keep the changelog and the decisions as a Lion model of the git history

Recorded 2026-11-14 in `history/notes/project-record-in-lion.json`.

**Context.** `CHANGELOG.md` was prose written by hand at each release, and the reasons behind Lion's design lived only in commit messages and in notes outside the repository. Nothing checked that every feature or fix had an entry, that a release's section listed what that release shipped, or that a changelog entry and the decision behind it agreed. Lion is a language for exactly this: facts, rules that derive the rest, invariants, and `why` for every conclusion.

**Decision.** The project record lives in `history/`. Decisions, changes, and releases are plain JSON files, one decision or one piece of work per file, and git is read in as facts: every commit with its parents, time, and message, every tag, and the commit that added each file of the record. A file renamed with nothing else changed keeps the commit that added it; git's renames by likeness are not followed, since two entries share most of their lines, and a new entry would take an old one's commit. Rules in `history/core.json` derive the rest. A change is made by the commits it names, or else by the commit that added its file, and it shipped in the first release whose commit has all of those commits behind it, so nobody writes down which release a change is in. Checks list every `feat` or `fix` commit that no entry records, every quote that is not in the commit message it cites, every breaking change that follows from no decision, and every release whose versions do not rise or whose tag points elsewhere. `CHANGELOG.md` and `DECISIONS.md` are computed by the Lion expressions in `history/outputs.json`, and the record's tests fail when either file is not what the record writes.

**Consequences.** `CHANGELOG.md` is no longer edited by hand: a change is recorded in `history/changes/`, and `bun run history write` writes the page. A commit that adds a feature or a fix without an entry fails the check from the next commit on, and in CI, which now fetches the whole history. The record runs on the workspace's own `@lionlang/core`, so a change to Lion that breaks the record's rules fails the tests: the project uses its own language every day. Importing the old changelog showed that its sections already matched what git says each release contained, and the first check found four tags that were never made, for three releases.

**Alternatives considered.**

- Markdown decision records beside a hand-written changelog, as most projects keep them. Nothing would check them against git or against each other, which is the problem the record solves.
- A changesets tool that collects entries and writes the changelog at release time. It writes text but knows nothing a rule could check, such as ancestry, decisions, or commits that have no entry, and it is another language beside Lion.
- Keep the record as a saved Lion database, the file `lion --database` reads and writes. The facts from git change with every commit, and a file in a commit cannot hold that commit's own hash. Plain entry files merge cleanly, and git itself stays the source of what was committed when.
- Write down the release each change belongs to. Ancestry decides it. While the history was backfilled, a fix first placed in 0.1.0 turned out to have reached `main` only after 0.1.1, which a written release would have hidden.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `project-record-format`: `lion-model-of-git`. "Keep the changelog and the decisions as a Lion model of the git history"
- Holds when Lion is run: `bun-run-history-write` exists. "a change is recorded in `history/changes/`, and `bun run history write` writes the page"
- Holds when Lion is run: `feat-commit-without-entry` is `check-fails`. "A commit that adds a feature or a fix without an entry fails the check from the next commit on, and in CI, which now fetches the whole history"
- Holds when Lion is run: `ci-git-history-depth` is `full`. "A commit that adds a feature or a fix without an entry fails the check from the next commit on, and in CI, which now fetches the whole history"
- Holds when Lion is run: `record-quote-not-in-commit-message` is `listed`. "Checks list every `feat` or `fix` commit that no entry records, every quote that is not in the commit message it cites, every breaking change that follows from no decision, and every release whose versions do not rise or whose tag points elsewhere"
- Holds when Lion is run: `record-breaking-change-without-decision` is `listed`. "Checks list every `feat` or `fix` commit that no entry records, every quote that is not in the commit message it cites, every breaking change that follows from no decision, and every release whose versions do not rise or whose tag points elsewhere"
- Holds when Lion is run: `record-release-versions-not-rising` is `listed`. "Checks list every `feat` or `fix` commit that no entry records, every quote that is not in the commit message it cites, every breaking change that follows from no decision, and every release whose versions do not rise or whose tag points elsewhere"
- Holds when Lion is run: `record-core-version` is `workspace`. "The record runs on the workspace's own `@lionlang/core`, so a change to Lion that breaks the record's rules fails the tests"
- Stated, not checked by running Lion: `missing-release-tags` is 4. "the first check found four tags that were never made, for three releases"
- Stated, not checked by running Lion: decided `change-release-placement`: `ancestry`. "so nobody writes down which release a change is in"
- Stated, not checked by running Lion: rule `changes-ship-by-ancestry` holds. "it shipped in the first release whose commit has all of those commits behind it"
- Holds when Lion is run: `record-file-renamed-unchanged` is `keeps-adding-commit`. "A file renamed with nothing else changed keeps the commit that added it"
- Holds when Lion is run: `record-rename-by-likeness` is `not-followed`. "git's renames by likeness are not followed"
- Holds when Lion is run: `history-core-json` exists. "Rules in `history/core.json` derive the rest"
- Holds when Lion is run: `history-outputs-json` exists. "`CHANGELOG.md` and `DECISIONS.md` are computed by the Lion expressions in `history/outputs.json`, and the record's tests fail when either file is not what the record writes"
- Holds when Lion is run: `changelog-not-what-record-writes` is `tests-fail`. "`CHANGELOG.md` and `DECISIONS.md` are computed by the Lion expressions in `history/outputs.json`, and the record's tests fail when either file is not what the record writes"
- Holds when Lion is run: rule `changelog-written-by-record` holds. "`CHANGELOG.md` is no longer edited by hand"

<a id="development-model"></a>

## development-model

Now: `one-record-of-claims`.

- 2026-11-14 `development-model`: `separate-research-model` over `review-by-hand`: "`history/research/` holds a model of Lion's development built with the lion-research skill." (`research-model-of-development.json`)
- 2026-11-16 `development-model`: `one-record-of-claims` over `separate-research-model`, was `separate-research-model`: "Every record of Lion's development is a claim, in `history/notes/`" (`one-record-of-claims.json`)

<a id="one-record-of-claims"></a>

### Lion's development is one record of claims, and what a decision asserts is checked against Lion

Recorded 2026-11-16 in `history/notes/one-record-of-claims.json`.

**Context.** The project kept its history twice. Hand-written change entries and decision files said what changed and why, and a research model read every commit into claims: a source's words and what they say. The two overlapped almost entirely, since most entries and decisions came from commits the research had read, yet the pages showed them side by side, the website's changelog listed changes beside what its commits said, and decision files were prose that nothing checked. What the record is for is a mechanically verifiable alternative to architectural decision records.

**Decision.** Every record of Lion's development is a claim, in `history/notes/`. A change is claims in the words the changelog shows; a decision is a notes file with its context, its alternatives, and claims for what it decides and what it asserts; the readers' notes on older commits are claims of the same kind. A claim is made by the commits it names, else by the commit it quotes, else by the commit that added its file, and ships in the oldest release that has all of them. Every page is written from items: a question with an answer, shown once, under the release that first shipped a claim giving it, in the latest claim's words, with every claim that gives it as a source. What a decision record asserts is checked against Lion at HEAD where a probe runs the case, and otherwise against what the repository says now. The website's changelog timeline is the one page that shows all of it. `history/changes/` and `history/decisions/` are gone, and so is `supersedes`: deciding a question again differently is a reversal the model derives.

**Consequences.** A change, the decision behind it, and every commit that says the same are one item with several sources, so nothing is listed twice. A decision says what it commits Lion to, and DECISIONS.md shows for each assertion whether it holds when Lion is run, is broken, is only stated, or was replaced by a later word. The old entries and decision files became claims written by agents from their own words, reusing the ids the commits' claims use, so a converted statement that disagrees with the commits or with Lion is a finding like any other. CHANGELOG.md lists every item but figures, so it is longer, and its bullets are claims' words.

**Alternatives considered.**

- Keep change entries and decision files beside the research's claims, and link them. That is what this replaces: one history kept twice, and a decision's prose that nothing checks.
- Give every claim one shape, a question and an answer, with alternatives making it a decision. The kinds of claim already say what each one answers, and a decision is clearer as a claim of its own beside the behavior it asserts.
- Make commit messages the only record. A commit message cannot be corrected later, and a decision's context and alternatives do not fit in one.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `development-model`: `one-record-of-claims`. "Every record of Lion's development is a claim, in `history/notes/`"
- Stated, not checked by running Lion: decided `development-page`: `changelog-timeline`. "The website's changelog timeline is the one page that shows all of it"
- Stated, not checked by running Lion: rule `items-shown-once` holds. "a question with an answer, shown once, under the release that first shipped a claim giving it, in the latest claim's words, with every claim that gives it as a source"
- Stated, not checked by running Lion: rule `decision-assertions-checked` holds. "What a decision record asserts is checked against Lion at HEAD where a probe runs the case, and otherwise against what the repository says now"
- Holds when Lion is run: `history-changes-and-decisions-folders` is removed. "`history/changes/` and `history/decisions/` are gone"
- Holds when Lion is run: `decision-supersedes-field` is removed. "and so is `supersedes`"
- Holds when Lion is run: `decision-reversal` is `derived`. "deciding a question again differently is a reversal the model derives"

<a id="research-model-of-development"></a>

### Keep a research model of Lion's development that checks the project against itself

Recorded 2026-11-14 in `history/notes/research-model-of-development.json`.

**Context.** The project record says what changed, when it shipped, and which decisions it follows, but not whether the project agrees with itself. Rules were stated in commit messages, the README, and AGENTS.md, and later commits changed behavior the rules still predicted without saying so; decisions were made, reversed, and made again; figures in commit messages were reported against baselines that did not chain. Nothing read the history as a whole, and nothing could be asked before a new decision whether it contradicts an old one.

**Decision.** `history/research/` holds a model of Lion's development built with the lion-research skill. Readers record what each commit states as quoted claims in five kinds: a feature, a behavior, a rule with the behavior it predicts and the cases it leaves out, a decision, and a figure. The README, AGENTS.md, and CLAUDE.md as they stand, each decision of the record, and probes that run a program on Lion at HEAD are sources too. A publisher's latest word counts. The frame states assumptions about the project, each with a rule that finds evidence against it, and every finding is either listed in `known.json`, waiting for a decision, or accepted with a reason in `accepted.json`. `bun run history research` builds the model and the page `docs/research.html`, and fails on a finding in neither list and on a listed finding the model no longer finds.

**Consequences.** Inconsistencies in the project's history are listed where everyone can see them, on the website and in the check, and a new one fails the record's tests until someone decides about it. A decision can say in the research's terms what it settles, with `"claims"` quoted from its own words, so it is checked against every rule and behavior as soon as it is written. The model is rebuilt from git, the notes, the decisions, and Lion itself, so only the notes, the probes, the lists of findings, and the page are kept in git. A commit nobody has read yet is listed but does not fail the check.

**Alternatives considered.**

- Review decisions by hand against the decision record. Nobody can hold every rule and every behavior in mind, and the inconsistencies the model found had gone unnoticed by every commit that made them.
- Keep `model.json` and the steps in git. The documents and decisions are dated by the commit that holds them, so the model changes with every commit and would always be out of date in the commit that writes it.
- Fail the check on every open finding. The history cannot be changed, so a finding in an old commit would fail every build until someone accepted it without deciding anything. A list of known findings, like the interop grid's, keeps them visible while it waits for a decision, and fails only on what is new.

**What it asserts, checked.**

- Holds when Lion is run: `research-model` exists. "`bun run history research` builds the model and the page `docs/research.html`, and fails on a finding in neither list and on a listed finding the model no longer finds"
- Holds when Lion is run: `research-unread-commit` is `listed-without-failing`. "A commit nobody has read yet is listed but does not fail the check."
- Stated, not checked by running Lion: `decision-claims` exists. "A decision can say in the research's terms what it settles, with `"claims"` quoted from its own words, so it is checked against every rule and behavior as soon as it is written."
- Holds when Lion is run: `research-probes` exists. "probes that run a program on Lion at HEAD are sources too"
- Stated, not checked by running Lion: rule `findings-wait-for-decision` holds. "every finding is either listed in `known.json`, waiting for a decision, or accepted with a reason in `accepted.json`"
- Replaced by a later word: decided `development-model`: `separate-research-model`. "`history/research/` holds a model of Lion's development built with the lion-research skill."
- Stated, not checked by running Lion: decided `research-model-storage`: `rebuilt-from-sources`. "The model is rebuilt from git, the notes, the decisions, and Lion itself, so only the notes, the probes, the lists of findings, and the page are kept in git."
- Stated, not checked by running Lion: decided `research-open-findings`: `known-findings-list`. "A list of known findings, like the interop grid's, keeps them visible while it waits for a decision, and fails only on what is new."
- Replaced by a later word: `research-page` exists. "`bun run history research` builds the model and the page `docs/research.html`"
- Stated, not checked by running Lion: rule `research-later-word-replaces-earlier` holds. "A publisher's latest word counts."
- Holds when Lion is run: `research-new-finding` is `fails-check`. "a new one fails the record's tests until someone decides about it"
- Holds when Lion is run: `research-listed-finding-no-longer-found` is `fails-check`. "and on a listed finding the model no longer finds"

<a id="project-record-form"></a>

## project-record-form

Now: `lion-model-of-git-history`.

- 2026-11-14 `project-record-form`: `lion-model-of-git-history`: "The project record. `history/` keeps Lion's changes, releases, and design decisions as a Lion model of the git history. Entries are plain JSON files; every commit, parent, and tag, and the commit that added each file, are facts; and rules derive the rest, such as the release that shipped each change, which is the oldest release whose commit reaches every commit that made it. `CHANGELOG.md` and the new `DECISIONS.md` are written from the record by Lion expressions, with `bun run history write`. `bun run history check` fails on a `feat` or `fix` commit that no entry records, a quote that is not in the commit message it cites, a breaking change that follows from no decision, a version that does not rise, a tag on the wrong commit, or a page that is not what the record writes, and the tests and CI run it. `bun run history ask` asks the record anything." (`project-record.json`)

<a id="project-record-format"></a>

## project-record-format

Now: `lion-model-of-git`.

- 2026-11-14 `project-record-format`: `lion-model-of-git` over `markdown-records`, `changesets`, `saved-database`: "Keep the changelog and the decisions as a Lion model of the git history" (`project-record-in-lion.json`)

<a id="research-model-storage"></a>

## research-model-storage

Now: `rebuilt-from-sources`.

- 2026-11-14 `research-model-storage`: `rebuilt-from-sources` over `model-in-git`: "The model is rebuilt from git, the notes, the decisions, and Lion itself, so only the notes, the probes, the lists of findings, and the page are kept in git." (`research-model-of-development.json`)

<a id="research-open-findings"></a>

## research-open-findings

Now: `known-findings-list`.

- 2026-11-14 `research-open-findings`: `known-findings-list` over `fail-on-every-finding`: "A list of known findings, like the interop grid's, keeps them visible while it waits for a decision, and fails only on what is new." (`research-model-of-development.json`)

<a id="direction-stopping"></a>

## direction-stopping

Now: `patience-since-last-payoff`.

- 2026-11-15 `direction-stopping`: `patience-since-last-payoff` over `every-miss`, `fixed-budget`: "A direction or a lead is set aside after as many misses in a row as its patience, counted since its last payoff" (`patience-since-last-payoff.json`)

<a id="patience-since-last-payoff"></a>

### A direction or a lead is set aside after as many misses in a row as its patience, counted since its last payoff

Recorded 2026-11-15 in `history/notes/patience-since-last-payoff.json`.

**Context.** Taylor's map-driven autoresearch keeps a map of ideas, runs experiments on some, and moves effort from the ideas that stall to the ones that pay. The reasoning skill's directions (ideas for improving a score) and the research skill's leads (lines of inquiry) both need a rule for when to stop spending on one. A direction's experiment pays off when its version improves a score; a lead's source pays off when it says something first-hand the lead covers.

**Decision.** Each direction and lead has a patience, 3 unless it says. Its misses are the experiments, or the sources read for it, that paid nothing and came after its last payoff; when they reach its patience it is set aside, and it stays in the model with why. A payoff starts the count again, as patience does in early stopping. Both skills use the one rule and the same names: `paid_off`, `miss`, `exhausted`, `live`, `progress`. The research recorder numbers the sources read for leads in the order their notes are recorded, so "in a row" has a meaning there too.

**Consequences.** A direction that keeps paying off keeps its budget, and one that never pays is dropped after its patience. The list of where to try next puts the live directions that paid off most first, then those tried least; it is advice, and the agent says why when it goes against it. A direction or lead can also wait: on a question it `needs` that only the user may answer (reasoning), or on the reader's choice of a sense of a question it pursues (research), and an answer otherwise rules a direction out.

**Alternatives considered.**

- Count every miss, not only those since the last payoff. The most productive direction also misses most often in absolute terms, so it would be the first set aside.
- A fixed number of experiments or sources for each, whatever they find. It spends as much on an idea that has stopped paying as on one that pays every time, which is what reallocating effort is meant to avoid.
- Let the model choose the next experiment. Which idea to try next weighs things the model does not hold, such as cost and how promising an untried idea looks; the model says what the evidence shows and the agent decides.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `direction-stopping`: `patience-since-last-payoff`. "A direction or a lead is set aside after as many misses in a row as its patience, counted since its last payoff"
- Stated, not checked by running Lion: `reasoning-progress` exists. "Both skills use the one rule and the same names: `paid_off`, `miss`, `exhausted`, `live`, `progress`"
- Stated, not checked by running Lion: `research-paid-off` exists. "Both skills use the one rule and the same names: `paid_off`, `miss`, `exhausted`, `live`, `progress`"
- Stated, not checked by running Lion: `research-miss` exists. "Both skills use the one rule and the same names: `paid_off`, `miss`, `exhausted`, `live`, `progress`"
- Stated, not checked by running Lion: `research-exhausted` exists. "Both skills use the one rule and the same names: `paid_off`, `miss`, `exhausted`, `live`, `progress`"
- Stated, not checked by running Lion: `research-live` exists. "Both skills use the one rule and the same names: `paid_off`, `miss`, `exhausted`, `live`, `progress`"
- Stated, not checked by running Lion: `research-progress` exists. "Both skills use the one rule and the same names: `paid_off`, `miss`, `exhausted`, `live`, `progress`"
- Holds when Lion is run: `research-lead-source-order` is `recording-order`. "The research recorder numbers the sources read for leads in the order their notes are recorded"
- Holds when Lion is run: `reasoning-next-direction-order` is `most-paid-off-first`. "The list of where to try next puts the live directions that paid off most first, then those tried least"
- Stated, not checked by running Lion: decided `next-experiment-choice`: `agent-decides`. "it is advice, and the agent says why when it goes against it"
- Holds when Lion is run: `reasoning-direction-needing-user-answer` is `waits`. "A direction or lead can also wait: on a question it `needs` that only the user may answer (reasoning), or on the reader's choice of a sense of a question it pursues (research)"
- Holds when Lion is run: rule `patience-since-last-payoff` holds. "Its misses are the experiments, or the sources read for it, that paid nothing and came after its last payoff; when they reach its patience it is set aside, and it stays in the model with why"
- Holds when Lion is run: `research-lead-ambiguous-question` is `waits`. "A direction or lead can also wait: on a question it `needs` that only the user may answer (reasoning), or on the reader's choice of a sense of a question it pursues (research)"
- Holds when Lion is run: `reasoning-direction-answered-otherwise` is `ruled-out`. "an answer otherwise rules a direction out"
- Stated, not checked by running Lion: `default-patience` is 3. "Each direction and lead has a patience, 3 unless it says"
- Holds when Lion is run: `direction-miss-count-after-payoff` is `reset`. "A payoff starts the count again, as patience does in early stopping"
- Holds when Lion is run: `exhausted-direction-in-model` is `kept-with-why`. "it stays in the model with why"
- Stated, not checked by running Lion: `reasoning-paid-off` exists. "Both skills use the one rule and the same names: `paid_off`, `miss`, `exhausted`, `live`, `progress`"
- Stated, not checked by running Lion: `reasoning-miss` exists. "Both skills use the one rule and the same names: `paid_off`, `miss`, `exhausted`, `live`, `progress`"
- Stated, not checked by running Lion: `reasoning-exhausted` exists. "Both skills use the one rule and the same names: `paid_off`, `miss`, `exhausted`, `live`, `progress`"
- Stated, not checked by running Lion: `reasoning-live` exists. "Both skills use the one rule and the same names: `paid_off`, `miss`, `exhausted`, `live`, `progress`"

<a id="next-experiment-choice"></a>

## next-experiment-choice

Now: `agent-decides`.

- 2026-11-15 `next-experiment-choice`: `agent-decides` over `model-chooses`: "it is advice, and the agent says why when it goes against it" (`patience-since-last-payoff.json`)

<a id="research-lead-done"></a>

## research-lead-done

Now: `corroborated`.

- 2026-11-15 `research-lead-done`: `corroborated` over `undisputed`, `any-answer`: "A research lead is done when every question it pursues has an answer two publishers give first-hand" (`lead-done-when-confirmed.json`)

<a id="lead-done-when-confirmed"></a>

### A research lead is done when every question it pursues has an answer two publishers give first-hand

Recorded 2026-11-15 in `history/notes/lead-done-when-confirmed.json`.

**Context.** The research skill's leads record what each line of inquiry set out to find. A lead needs an end besides running out of patience, and the core already says what confirmation is: an answer two publishers give first-hand, with relays not counted.

**Decision.** A lead pursues questions written as patterns: a record covers every answered question that has its keys and values, so `{"warehouses": "tarnwell"}` covers the count on every date. Senses the reader set aside are not covered. The lead is done when every pattern covers an answer that is `corroborated`. Disputes do not hold a lead open; `disputed` reports them as before.

**Consequences.** In the Tarnwell corpus, the lead for an outside count of warehouses is done once the licensing registry says 37 first-hand, though Cargo Ledger's 39 is still a dispute. A question only one publisher can answer never finishes its lead, which then runs out of patience, and the report says that nobody independent gives it.

**Alternatives considered.**

- Done only when the covered questions are also undisputed. One outlier source would keep a lead open for as long as anyone kept reading, and the dispute is already a finding of its own.
- Done when any source answers the question. One publisher's word repeated by ten outlets would finish it, which is the mistake the research core exists to catch.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `research-lead-done`: `corroborated`. "A research lead is done when every question it pursues has an answer two publishers give first-hand"
- Holds when Lion is run: rule `research-counts-publishers` holds. "an answer two publishers give first-hand, with relays not counted"
- Holds when Lion is run: rule `lead-done-when-confirmed` holds. "The lead is done when every pattern covers an answer that is `corroborated`"
- Holds when Lion is run: `research-lead-pattern-coverage` is `matching-keys-and-values`. "a record covers every answered question that has its keys and values"
- Holds when Lion is run: `research-lead-set-aside-sense` is `not-covered`. "Senses the reader set aside are not covered"
- Holds when Lion is run: `research-lead-disputed-answer` is `done`. "Disputes do not hold a lead open"
- Holds when Lion is run: `research-lead-single-publisher-question` is `never-done`. "A question only one publisher can answer never finishes its lead"

<a id="score-direction"></a>

## score-direction

Now: `rule-per-direction`.

- 2026-11-15 `score-direction`: `rule-per-direction` over `negate-lower-is-better`: "one rule each for lower and higher, where negating lower-is-better scores would have saved three rules and shown `-62 > -117`" (`score-improves-past-noise.json`)

<a id="score-improves-past-noise"></a>

### A version improves a score when its worst run beats the best that any earlier version was sure to give

Recorded 2026-11-15 in `history/notes/score-improves-past-noise.json`.

**Context.** The reasoning skill now keeps the record of an experiment loop, after Karpathy's autoresearch and Mike Taylor's map-driven version of it: change the files, run a score, keep the change if the score got better, revert it otherwise. A benchmark's time or an agent eval's grade moves from run to run, so a loop that compares one run with one run keeps changes that only got lucky, and an agent that may run again when a result disappoints can stop once it is ahead.

**Decision.** A score's runs in a version are its range, and what the version is sure to give is its worst run. The best a score has been is the best of those across versions. A version improves a score when its worst run beats the best that the versions which appeared before it were sure to give; which came before is the order the files first held each state. With one run each this is beating the best so far. Runs of a score that differ are its spread, so `disputed` leaves scores out. The files as they are now have regressed when every run on them is worse than the best.

**Consequences.** Best, improvement, and regression rest on the one notion of what a version is sure to give, so a lucky run counts on neither side. Another run of a version can only leave what it is sure to give as it was or make it worse. On the new version, that can take an improvement back. On an earlier version, it can only keep an improvement or make it larger, and only the first run of an earlier version that had none can take one back: the verdicts follow the evidence, not the order it came in. In the first trial an agent's dropped change ran 11, 11, and 22 ms; a rule that took the best from any single run named it the best on its 11, and under this rule the best is 13, the worst run of the version the agent kept. The skill asks for the same number of runs on each version, since a version run once has only the one run to be sure of. `why` on an improvement ends in the runs it compared and a check such as `["number/lessThan", 62, 117]`, because the rules compare the values as recorded: one rule each for lower and higher, where negating lower-is-better scores would have saved three rules and shown `-62 > -117`.

**Alternatives considered.**

- Every run of the version beats every run of every earlier version. A score with a ceiling can never improve once any run reaches it. In the loop over the research skill, the baseline's two runs passed 17 and 23 of 23 checks; the next versions were sure to give 22 and then 23, and this rule called both changes misses because of the baseline's one lucky 23.
- Compare the mean of each version's runs. With the few runs an agent makes, a mean moves with every run, so an improvement inside the noise gets claimed, and stopping once the mean is ahead is the easiest way to claim one.
- An improvement must clear a margin the score declares. A margin is a number the agent picks, and a wrong one either hides real improvements or admits noise; the runs themselves show how far a score moves.
- Compare one run with one run, as autoresearch does. It is the same rule when each version has one run, and ignores the others when a version has more.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `score-improvement`: `worst-run-beats-best-sure`. "A version improves a score when its worst run beats the best that the versions which appeared before it were sure to give"
- Holds when Lion is run: `reasoning-why-improvement` is `runs-and-check`. "`why` on an improvement ends in the runs it compared and a check such as `["number/lessThan", 62, 117]`"
- Stated, not checked by running Lion: decided `score-direction`: `rule-per-direction`. "one rule each for lower and higher, where negating lower-is-better scores would have saved three rules and shown `-62 > -117`"
- Stated, not checked by running Lion: `reasoning-experiment-loop` exists. "The reasoning skill now keeps the record of an experiment loop"
- Holds when Lion is run: rule `score-improves-past-noise` holds. "A version improves a score when its worst run beats the best that any earlier version was sure to give"
- Holds when Lion is run: `reasoning-score-sure-to-give` is `worst-run`. "what the version is sure to give is its worst run"
- Holds when Lion is run: `reasoning-score-best` is `best-sure-to-give-across-versions`. "The best a score has been is the best of those across versions."
- Holds when Lion is run: `reasoning-score-one-run-each` is `beats-best-so-far`. "With one run each this is beating the best so far."
- Holds when Lion is run: `reasoning-score-runs-differ` is `spread-not-dispute`. "Runs of a score that differ are its spread, so `disputed` leaves scores out."
- Holds when Lion is run: `reasoning-current-runs-all-worse-than-best` is `regressed`. "The files as they are now have regressed when every run on them is worse than the best."
- Holds when Lion is run: `reasoning-improvement-after-better-earlier-run` is `kept`. "On an earlier version, it can only keep an improvement or make it larger"
- Holds when Lion is run: `reasoning-runs-per-version` is `same-number`. "The skill asks for the same number of runs on each version"

<a id="score-improvement"></a>

## score-improvement

Now: `worst-run-beats-best-sure`.

- 2026-11-15 `score-improvement`: `worst-run-beats-best-sure` over `every-run-beats-every-run`, `mean-of-runs`, `declared-margin`, `one-run-against-one-run`: "A version improves a score when its worst run beats the best that the versions which appeared before it were sure to give" (`score-improves-past-noise.json`)

<a id="score-requirements"></a>

## score-requirements

Now: `requires-list`.

- 2026-11-15 `score-requirements`: `requires-list` over `requirement-as-belief`, `agent-discards-broken-versions`: "A score can list `requires`: questions and the answers a version must have, such as no failing tests." (`score-requirements.json`)

<a id="score-requirements"></a>

### A version's runs of a score count only where what the score requires holds

Recorded 2026-11-15 in `history/notes/score-requirements.json`.

**Context.** An experiment loop that keeps whatever scores best keeps the change that makes a benchmark fast by breaking what it measures. In the skill's own trial, an early exit cut a sort's comparisons from 117 to 27 and failed a test. The reasoning skill already had beliefs, but a belief is judged from the version it was formed in on and stays contradicted once contradicted, which is the wrong rule for a condition each version must meet on its own.

**Decision.** A score can list `requires`: questions and the answers a version must have, such as no failing tests. Where one is unanswered, or answered otherwise in any run, the version has no score: no range, no best, no improvement. `unmet(version, score, question, needed)` lists such versions.

**Consequences.** A requirement has to be run on each version, as the score is, so a change is not kept until both have run on it. The skill tells the agent to fix or drop such a change and never to relax the requirement to let a score count.

**Alternatives considered.**

- Record the requirement as a belief. A belief contradicted in one version stays contradicted, so one broken experiment would mark every later version.
- Leave it to the agent to discard broken versions. An unwritten check is the one that gets skipped, and the record would still call the broken version the best.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `score-requirements`: `requires-list`. "A score can list `requires`: questions and the answers a version must have, such as no failing tests."
- Holds when Lion is run: rule `score-requirements` holds. "A version's runs of a score count only where what the score requires holds"
- Holds when Lion is run: `reasoning-score-requirement-unmet` is `no-score`. "Where one is unanswered, or answered otherwise in any run, the version has no score: no range, no best, no improvement."
- Stated, not checked by running Lion: `reasoning-score-requires` exists. "A score can list `requires`"
- Stated, not checked by running Lion: `reasoning-unmet` exists. "`unmet(version, score, question, needed)` lists such versions."
- Holds when Lion is run: `reasoning-change-before-requirement-run` is `not-kept`. "a change is not kept until both have run on it"
- Holds when Lion is run: `reasoning-change-failing-requirement` is `fixed-or-dropped`. "The skill tells the agent to fix or drop such a change and never to relax the requirement to let a score count."
- Holds when Lion is run: rule `beliefs-judged-from-their-version` holds. "a belief is judged from the version it was formed in on and stays contradicted once contradicted"

<a id="development-page"></a>

## development-page

Now: `changelog-timeline`.

- 2026-11-16 `development-page`: `changelog-timeline` over `research-explorer`: "The website's changelog timeline is the one page that shows all of it" (`one-record-of-claims.json`)

<a id="failed-feature-probe"></a>

## failed-feature-probe

Now: `reported`.

- 2026-11-16 `failed-feature-probe`: `reported` over `answers-false`: "A feature's probe that gives neither has answered nothing, and the build reports it" (`probes-observe-the-repository.json`)

<a id="probes-observe-the-repository"></a>

### A probe can read the repository, run a declared command, and answer for a feature

Recorded 2026-11-16 in `history/notes/probes-observe-the-repository.json`.

**Context.** A decision record's assertions are checked against Lion at HEAD where a probe runs the case, and are only stated otherwise. A probe was a Lion program run with the standard library alone, and Lion's library reads no file and runs no command, so a probe could show how Lion evaluates and nothing else. Most of what the project decides is not about evaluation: which version of Effect it uses, what the pre-commit hook and CI run, whether every library function has an example in the docs. Those assertions could never hold or be broken, however wrong they became.

**Decision.** The host that runs the probes gives each probe's program functions beside the standard library. `["repo/files", path]` gives the paths of the files under a folder of the repository, `["repo/read", path]` gives the text of a file of the repository, `["repo/json", path]` gives a JSON file as a value, and `["repo/run", name]` runs a command that `history/research/commands.json` declares and gives its exit code and what it wrote, as `{"exit", "output"}`. `["lion/special-form?", name]` says whether Lion has a special form of that name, since a special form is not a value a program can ask about. A path that leads out of the repository, a path that names no file, and a command the file does not declare each fail, and a probe that fails is the behavior `error`, as before; `repo/files` gives no paths for a path that names nothing, so a probe can say that a file is gone. A declared command is the words of one command line, with no shell between them, and it runs once in a build, however many probes ask for it. A command that needs more than a line is a script in `packages/history/commands/` that the line runs. A probe answers one question, as a claim does: a behavior's probe gives the word for its case, and a feature's probe gives true when the feature is there and false when it is not. A feature's probe that gives neither has answered nothing, and the build reports it, with any question two probes answer. What a probe sees is recorded as a claim of Lion at HEAD, like any other observation, so the rules that check an assertion did not change.

**Consequences.** A decision about how the project is set up is checked the way a decision about Lion's behavior is. With probes for three records, on Effect 4, on the quality gates, and on examples in the docs, thirteen assertions that were only stated held when the repository was read. With probes of features, 101 more hold in 34 records: that a library function, a special form, a module, a package, a command, an option, a file, a page, an error, or a tool is there, or is gone. With probes of behaviors, 183 more hold in 42 records, 153 behaviors and 30 rules, and every record has an assertion that is checked. The probes also showed where the record was wrong. A claim that a recursive rule's head variables come from facts had been replaced by weak acyclicity and now reads as replaced; a sentence about what another run of an earlier version does to an improvement is not what the reasoning skill's rules give, and waits for a decision among the known findings; and a comment that described how beliefs used to be judged was corrected. Lion still evaluates in memory: the functions belong to the host of the probes, not to the library, and a Lion program run anywhere else does not have them. Adding a command a probe may run is a change to one file that lists every such command. Many probes search a file's text for the words that declare a thing, so a thing declared in other words reads as missing, and a step of the hook or of CI moved into a script the file calls does too. A build runs each declared command, so a slow command makes every `bun run history check` slower; the one declared now, the check of the docs, takes under a second.

**Alternatives considered.**

- Add functions that read files and run commands to the standard library. A Lion program must be able to be evaluated entirely in memory, and a library function is in every program. A host function is in the programs of the host that gives it.
- Let a probe run any shell command. A record of decisions would then run whatever its newest entry says, on every check and in CI. Declared commands keep what may run in one file, as command lines no shell reads.
- Call the functions inside the model's rules instead of recording what a probe saw. A rule that reads a file gives a different answer when the file changes, so the saved model would no longer be what `bun run history ask` answers from, and `why` could not show what was seen.
- Keep such assertions as stated. That leaves most decisions unchecked: 526 of 707 assertions were only stated.
- Give a failed probe of a feature the answer false. A probe with a mistake in it would then say that the feature is gone, and a record that asserts it is gone would hold for the wrong reason. A probe of a behavior that fails gives `error`, a word no record asserts by accident.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `probe-reach`: `lion-and-repository`. "The host that runs the probes gives each probe's program functions beside the standard library"
- Holds when Lion is run: `probe-lists-missing-path` is `none`. "`repo/files` gives no paths for a path that names nothing"
- Holds when Lion is run: `probe-asks-special-form` is `told`. "`["lion/special-form?", name]` says whether Lion has a special form of that name"
- Stated, not checked by running Lion: decided `probe-questions`: `behaviors-and-features`. "a feature's probe gives true when the feature is there and false when it is not"
- Stated, not checked by running Lion: decided `failed-feature-probe`: `reported`. "A feature's probe that gives neither has answered nothing, and the build reports it"
- Stated, not checked by running Lion: `probe-command-scripts` exists. "A command that needs more than a line is a script in `packages/history/commands/` that the line runs"
- Holds when Lion is run: rule `probes-observe-repository` holds. "A decision about how the project is set up is checked the way a decision about Lion's behavior is"
- Holds when Lion is run: `probe-reads-repository-file` is `text`. "`["repo/read", path]` gives the text of a file of the repository"
- Holds when Lion is run: `probe-reads-json-file` is `value`. "`["repo/json", path]` gives a JSON file as a value"
- Holds when Lion is run: `probe-runs-declared-command` is `exit-and-output`. "runs a command that `history/research/commands.json` declares and gives its exit code and what it wrote"
- Holds when Lion is run: `probe-path-outside-repository` is `error`. "A path that leads out of the repository, a path that names no file, and a command the file does not declare each fail"
- Holds when Lion is run: `probe-runs-undeclared-command` is `error`. "A path that leads out of the repository, a path that names no file, and a command the file does not declare each fail"
- Holds when Lion is run: rule `in-memory-evaluation` holds. "the functions belong to the host of the probes, not to the library"
- Holds when Lion is run: `probe-lists-repository-files` is `paths`. "`["repo/files", path]` gives the paths of the files under a folder of the repository"

<a id="probe-questions"></a>

## probe-questions

Now: `behaviors-and-features`.

- 2026-11-16 `probe-questions`: `behaviors-and-features` over `behaviors-only`: "a feature's probe gives true when the feature is there and false when it is not" (`probes-observe-the-repository.json`)

<a id="probe-reach"></a>

## probe-reach

Now: `lion-and-repository`.

- 2026-11-16 `probe-reach`: `lion-and-repository` over `lion-only`, `any-shell-command`, `library-functions`: "The host that runs the probes gives each probe's program functions beside the standard library" (`probes-observe-the-repository.json`)

<a id="answers-of-a-rule-body"></a>

## answers-of-a-rule-body

Now: `batches`.

- 2026-11-16 `answers-of-a-rule-body`: `batches` over `every-answer-at-once`, `one-answer-at-a-time`: "A rule body hands its answers on a batch at a time" (`derived-rows-follow-changes.json`)

<a id="derived-rows-follow-changes"></a>

### What a database derived follows a change to its facts

Recorded 2026-11-16 in `history/notes/derived-rows-follow-changes.json`.

**Context.** Every change to facts forgot everything the database had derived, so the next query derived it again from nothing. On a database of one million facts, adding one fact and asking every group's total again took 1.6 seconds, each time, and asking which rows a rule with `not` gives took 1.1 seconds; an agent that keeps a model of its work, or a research model that grows by one source at a time, paid for the whole model on every step. A `fact` or `retract` form also copied every relation it wrote to whenever the database held an invariant, a relation's `schema` among them, so that it could be undone: loading 100,000 facts one form at a time into a relation with a schema did not finish in a minute, where it takes half a second without the schema. And a rule body built the list of every answer of each goal before the next goal ran, so deriving 4.5 million paths held 9.2 gigabytes at its peak. The benchmarks time one size, 20,000 facts at most, and showed none of it.

**Decision.** A database keeps what it derived when facts change, and follows the change through it, a group of relations at a time in the order they depend on each other. A changed row reaches every row that an answer using it gave or would give; the rows it reaches are taken out and derived again from the facts as they now are, and new rows go through the rules in rounds. An answer uses a row that one of its relation goals matched, and a row that a relation goal under `not` matches; an aggregated row is reached through its group, which is combined again from its matches. A relation whose rules ask about a changed relation any other way, in a `find` or as a value, that rules invent rows of, whose aggregate recurses, or whose rules hold a function from the host, is forgotten with every relation that reads it and derived again when something next reads it. A change is undone by taking back each row it added or removed, in place, instead of copying the relation first. A rule body hands its answers on a batch at a time, so it holds a few batches however many answers it has, and a row a rule derives joins its relation once the body has run. A model keeps the answer that derived each row as a list of the values of the rule's variables. A failed assertion shows as its example the first answer in sort order.

**Consequences.** A change costs what it reaches, not what the database holds: at one million facts, adding a fact and asking every group's total again takes 23 milliseconds instead of 1.6 seconds, and loading facts one form at a time into a relation with a schema grows as the facts do. Deriving 4.5 million paths holds 2.1 gigabytes at its peak instead of 9.2. What the database has derived still never changes an answer, but it changes the order answers are found in: rows a change derives again come after the rows that stayed, so answer order now depends on the changes a database has seen, and `"order"` is the way to fix it. The example in an assertion's message would have depended on that order, which is why it is now the first answer in sort order. `why` explains a row by an answer that gives it from rows that hold; which answer that is can differ from the one a database that derived nothing before would show, when several give the row. A change an invariant refuses forgets what was derived, so the query after a refused change derives again. The first time a relation is read it is still derived in full. The engine is 832 lines larger, 8.6 percent: 10,472 lines of code where it had 9,640.

**Alternatives considered.**

- Forget only the relations that read what changed. The relation that read the changed row is still derived again in full, so a change to a large relation still costs the whole relation: it helps only a change to facts that no large rule reads.
- Count the answers that give each row, and remove a row when its count reaches zero. Counts cannot tell a row that recursion supports through itself from one that still holds, and a count for every row is more memory where memory is what limits a database.
- Keep every group's matches, to change an aggregate by one match. It keeps every match of every aggregate for as long as the database lives. Combining a reached group again from its matches reads only that group, through an index, and keeps nothing.
- Undo the upkeep when an invariant refuses a change. It needs a log of every row and every derivation the upkeep touched. A refused change is the rare case, and forgetting what was derived is always right.
- Keep rows on disk, or stream facts through without holding them. A Lion program is evaluated entirely in memory. Recursion needs the rows it has derived to know when to stop, an aggregate needs its group, and `not` needs every row of what it asks about, so only what a rule body holds while it runs can be streamed, and that is what batches do.
- Hand on one answer at a time. Each answer would pay for the machinery that runs a goal, which a batch pays once. Batches hold as little as matters, and keep the order answers are found in.

**What it asserts, checked.**

- Holds when Lion is run: rule `derived-rows-follow-fact-changes` holds. "A database keeps what it derived when facts change, and follows the change through it"
- Replaced by a later word: `derived-rows-after-refused-change` is `derived-again`. "A change an invariant refuses forgets what was derived"
- Stated, not checked by running Lion: `million-facts-change-then-every-group-total-ms` is 23. "adding a fact and asking every group's total again takes 23 milliseconds instead of 1.6 seconds"
- Stated, not checked by running Lion: `million-nodes-every-path-peak-mb` is 2146. "Deriving 4.5 million paths holds 2.1 gigabytes at its peak instead of 9.2"
- Stated, not checked by running Lion: `core-code-lines` is 10472. "The engine is 832 lines larger, 8.6 percent: 10,472 lines of code where it had 9,640"
- Stated, not checked by running Lion: decided `derived-rows-on-fact-change`: `follow-the-change`. "A database keeps what it derived when facts change, and follows the change through it"
- Holds when Lion is run: `derived-rows-after-fact-change` is `followed`. "A changed row reaches every row that an answer using it gave or would give"
- Stated, not checked by running Lion: decided `undoing-a-change-to-facts`: `take-back-each-row`. "A change is undone by taking back each row it added or removed, in place, instead of copying the relation first"
- Stated, not checked by running Lion: decided `answers-of-a-rule-body`: `batches`. "A rule body hands its answers on a batch at a time"
- Stated, not checked by running Lion: decided `assertion-example-answer`: `first-in-sort-order`. "A failed assertion shows as its example the first answer in sort order"
- Stated, not checked by running Lion: `assertion-example-answer` is `first-in-sort-order`. "A failed assertion shows as its example the first answer in sort order"
- Stated, not checked by running Lion: `answer-order-after-fact-changes` is `depends-on-changes`. "so answer order now depends on the changes a database has seen"
- Holds when Lion is run: `derived-rows-present-vs-absent-answers` is `same`. "What the database has derived still never changes an answer"

<a id="assertion-example-answer"></a>

## assertion-example-answer

Now: `first-in-sort-order`.

- 2026-11-16 `assertion-example-answer`: `first-in-sort-order` over `first-found`: "A failed assertion shows as its example the first answer in sort order" (`derived-rows-follow-changes.json`)

<a id="derived-rows-on-fact-change"></a>

## derived-rows-on-fact-change

Now: `follow-the-change`.

- 2026-11-16 `derived-rows-on-fact-change`: `follow-the-change` over `forget-everything`, `forget-readers-of-what-changed`, `count-answers-per-row`: "A database keeps what it derived when facts change, and follows the change through it" (`derived-rows-follow-changes.json`)

<a id="undoing-a-change-to-facts"></a>

## undoing-a-change-to-facts

Now: `take-back-each-row`.

- 2026-11-16 `undoing-a-change-to-facts`: `take-back-each-row` over `copy-the-relation`: "A change is undone by taking back each row it added or removed, in place, instead of copying the relation first" (`derived-rows-follow-changes.json`)

<a id="derived-rows-on-refused-change"></a>

## derived-rows-on-refused-change

Now: `follow-back`.

- 2026-11-17 `derived-rows-on-refused-change`: `follow-back` over `forget-everything`, `log-the-upkeep`: "A change an invariant refuses is followed back" (`every-change-is-followed.json`)

<a id="every-change-is-followed"></a>

### Every change is followed, and a relation that cannot be followed is derived again on its own

Recorded 2026-11-17 in `history/notes/every-change-is-followed.json`.

**Context.** A change to facts was followed through relation goals, goals under `not`, and aggregates. Everything else fell back to forgetting. A relation whose rule asked about a changed relation in a `find` or as a value, a relation that rules invent rows of, an aggregate that recurses, and a relation whose rule holds a function from the host were forgotten with every relation that read them. So was everything the database had derived after a `rule` form, after a change an invariant refused, and for every goal-directed query. With one million facts, adding a fact and asking a count that can be zero, the documented way to count with a `find`, took 0.26 seconds each time, and a fact an invariant refused cost 2.7 seconds, to derive again what the refusal had not changed; with 100,000 roads, adding a road and asking every shortest distance took 0.7 seconds. The mutation check rewrote the working tree while its tests ran, so nothing could be edited during it.

**Decision.** A relation goal is followed wherever it stands in a rule: in its body, under `not`, in a `find`, in a goal used as a value, or in its head. A changed row is matched against the goal with the rest of the rule's body beside it, without the tests that ask a question, so every answer the row is part of is found. A row is named by the head values that ask nothing, so a row whose other values a `find` or an aggregate gave is reached through those. An aggregate that recurses goes on from the row a group has, since its value moves one way, and only a group a lost row reached starts over. A rule that invents is followed where it invents alone, into a relation with no key: a fact of its relation is then a row its answers use. A relation that cannot be followed is derived again and compared with what it was, when something has read it since the last change; then the relations that read it are followed. One nobody has read since is forgotten until something reads it. A `rule` form derives again the relations whose rules changed and keeps the rows of every other. A change an invariant refuses is followed back. A goal-directed query keeps what it derived and follows changes, for up to 32 queries. The mutation check breaks copies of the working tree, four at a time.

**Consequences.** At one million facts, adding a fact and asking a count that can be zero takes 13 milliseconds instead of 0.26 seconds, and a fact an invariant refused costs 0.23 seconds instead of 2.7, which is the time to give the 490,000 answers asked for afterwards. With 100,000 roads, adding a road and asking every shortest distance takes 15 milliseconds instead of 0.7 seconds, and with 100,000 facts, adding a fact and asking a rule that invents takes 70 milliseconds instead of a second. A relation that cannot be followed is one that rules invent rows of into a relation with a key or beside other rules, one whose rule holds a function from the host, or one whose rule reads a changed relation through a schema; it costs its own derivation at each change that touches it, once it was read, and nothing when nobody reads between changes. The message of a refused change is made from the answers that use a new row, which are all the invariant has. Deriving again happens when the change is made, so a rule that fails on the new facts fails then; what was derived is then forgotten, and the next reader is the one it fails, as before. The engine is 706 lines larger: 11,178 lines of code where it had 10,472.

**Alternatives considered.**

- Forget what cannot be followed, with everything that reads it. It is what the database did. One rule with a `find` or a host function made every relation that read it start over at each change.
- Always derive again what cannot be followed. Loading facts one form at a time would derive such a relation again for each form, though nobody reads it between them. Deriving it again only once it was read costs at most one derivation nobody asked for.
- Follow a rule that invents in every case. What a rule invents depends on what holds when it runs: rules invent all at once, round by round, and a key can make an unknown one with a value. Where a rule invents beside other rules or into a keyed relation, the rows a change would give depend on the order things were invented in, and only deriving again gives the rows a database that derived nothing would give.
- Run mutations in the working tree, and stop editing while they run. A change to the engine has a hundred mutations to run, and nothing could be done meanwhile. A copy for each job also lets several run at once.

**What it asserts, checked.**

- Stated, not checked by running Lion: `find-over-changed-relation-after-change` is `followed`. "A relation goal is followed wherever it stands in a rule: in its body, under `not`, in a `find`, in a goal used as a value, or in its head"
- Stated, not checked by running Lion: `goal-directed-rows-after-fact-change` is `followed`. "A goal-directed query keeps what it derived and follows changes, for up to 32 queries"
- Stated, not checked by running Lion: decided `where-mutations-run`: `copies-of-the-working-tree`. "The mutation check breaks copies of the working tree, four at a time"
- Stated, not checked by running Lion: `core-code-lines` is 11178. "The engine is 706 lines larger: 11,178 lines of code where it had 10,472"
- Stated, not checked by running Lion: `million-facts-change-then-count-with-zeros-ms` is 13. "adding a fact and asking a count that can be zero takes 13 milliseconds instead of 0.26 seconds"
- Stated, not checked by running Lion: `hundred-thousand-roads-change-then-distances-ms` is 15. "adding a road and asking every shortest distance takes 15 milliseconds instead of 0.7 seconds"
- Stated, not checked by running Lion: `million-facts-refused-change-then-every-row-ms` is 230. "a fact an invariant refused costs 0.23 seconds instead of 2.7"
- Stated, not checked by running Lion: `recursive-aggregate-after-fact-change` is `followed`. "An aggregate that recurses goes on from the row a group has"
- Replaced by a later word: decided `rule-that-invents-on-change`: `follow-where-it-invents-alone`. "A rule that invents is followed where it invents alone, into a relation with no key"
- Holds when Lion is run: rule `unfollowed-relations-derived-again` holds. "A relation that cannot be followed is derived again and compared with what it was, when something has read it since the last change; then the relations that read it are followed"
- Stated, not checked by running Lion: decided `unfollowable-relation-on-change`: `derive-again-and-compare-once-read`. "A relation that cannot be followed is derived again and compared with what it was, when something has read it since the last change; then the relations that read it are followed"
- Stated, not checked by running Lion: decided `derived-rows-on-rule-change`: `derive-again-what-changed`. "A `rule` form derives again the relations whose rules changed and keeps the rows of every other"
- Stated, not checked by running Lion: `derived-rows-after-rule-change` is `kept-where-rules-did-not-change`. "A `rule` form derives again the relations whose rules changed and keeps the rows of every other"
- Stated, not checked by running Lion: decided `derived-rows-on-refused-change`: `follow-back`. "A change an invariant refuses is followed back"
- Stated, not checked by running Lion: `derived-rows-after-refused-change` is `kept`. "A change an invariant refuses is followed back"

<a id="derived-rows-on-rule-change"></a>

## derived-rows-on-rule-change

Now: `derive-again-what-changed`.

- 2026-11-17 `derived-rows-on-rule-change`: `derive-again-what-changed` over `forget-everything`: "A `rule` form derives again the relations whose rules changed and keeps the rows of every other" (`every-change-is-followed.json`)

<a id="rule-that-invents-on-change"></a>

## rule-that-invents-on-change

Now: `weighted-rows`.

- 2026-11-17 `rule-that-invents-on-change`: `follow-where-it-invents-alone` over `follow-every-case`, `derive-again-every-case`: "A rule that invents is followed where it invents alone, into a relation with no key" (`every-change-is-followed.json`)
- 2026-11-18 `rule-that-invents-on-change`: `follow-a-component-at-a-time` over `follow-where-it-invents-alone`, `derive-again-every-case`, `track-rounds-per-row`, `skolem-for-keyed-relations`, `weighted-rows`: "A group whose rules invent into a relation with a key or beside other rules, or make values one, is followed a component of values at a time" (`follow-a-component-at-a-time.json`)
- 2026-11-19 `rule-that-invents-on-change`: `weighted-rows` over `follow-a-component-at-a-time`, `derive-again-every-case`, `skolem-for-keyed-relations`, was `follow-where-it-invents-alone`: "The answers of a rule that invents are rows of a relation of their own, and each is asked at the end of the stage it is first held in whether a row held by then gives its head." (`rows-carry-weights.json`)

<a id="follow-a-component-at-a-time"></a>

### A group whose rules invent or make values one follows a change a component of values at a time

Recorded 2026-11-18 in `history/notes/follow-a-component-at-a-time.json`.

**Context.** A change to facts was followed row by row through every relation except a few, which were derived again in full and compared. Among them was a relation that rules invent rows of when it has a key or other rules beside them, and a group with an equality rule: there, the rows a change gives seemed to depend on the order things were invented in and made one, so the decision every-change-is-followed derived such a group again. That cost grew with the whole group: giving one more person a mother in a program where a key makes twins share one took 34 milliseconds with 1,000 people and 622 with 16,000. Since 91f41a5, the value a class of values made one keeps depends only on the class, so a group's rows no longer depend on the order its values were made one.

**Decision.** A group whose rules invent into a relation with a key or beside other rules, or make values one, is followed a component of values at a time when each argument of its rules' relation goals is a variable or a value, the goals of each rule share variables, and nothing else in their bodies asks a question. A change reaches the values its rows hold, and every value a row of the group, or a row its goals read, joins to them. That component is derived again beside the model, from its own rows alone, by the same rounds the group is derived in, and its rows replace the ones it had. A group whose rules join rows some other way is still derived again and compared.

**Consequences.** An answer of such a rule combines only rows that share values, and so do the checks of rules that invent, keys, and equality rules, so the group's rows are what each component derives on its own: a database that followed a change answers as one that derived nothing. Giving one more person a mother where a key makes twins share one takes under a millisecond whatever the number of people. The first change builds an index of each relation by the columns its goals join through, once, which costs a look at every row. A rule with a pattern, a computed value, or a question in its body, or with goals that share no variable, still makes its group derived again.

**Alternatives considered.**

- Keep deriving such a group again in full. A change costs the whole group, which is what following changes is for avoiding.
- Keep, for every row, the round of inventions it first held in, and follow a change round by round. It keeps more for every row and needs every round followed in order; deriving the one component the change touched gives the same rows with what Lion already has.
- Invent for every answer, even where the head holds, and let keys make the extra unknowns one. It changes which unknown names a class of values in some programs, which a program can see.
- Rewrite how changes are followed around rows that carry counts, as DBSP does. It reverses derived-rows-follow-changes, which chose not to keep a count for every row, and it would replace the engine before it removed a single special case.

**What it asserts, checked.**

- Replaced by a later word: decided `rule-that-invents-on-change`: `follow-a-component-at-a-time`. "A group whose rules invent into a relation with a key or beside other rules, or make values one, is followed a component of values at a time"
- Stated, not checked by running Lion: `keyed-invention-after-fact-change` is `followed`. "A group whose rules invent into a relation with a key or beside other rules, or make values one, is followed a component of values at a time"
- Stated, not checked by running Lion: `equality-rule-group-after-fact-change` is `followed`. "A group whose rules invent into a relation with a key or beside other rules, or make values one, is followed a component of values at a time"
- Holds when Lion is run: rule `unfollowed-relations-derived-again` holds. "A group whose rules join rows some other way is still derived again and compared."

<a id="rows-carry-weights"></a>

### Rows carry weights and the time they hold, and every change is a change to candidates

Recorded 2026-11-19 in `history/notes/rows-carry-weights.json`.

**Context.** A change to facts was followed by taking out every row that an answer using a changed row gave, and deriving those rows again. An aggregated row was combined again from all its matches, a rule that invents alone had a way of its own, and a group whose rules invent into a keyed relation or make values one was followed a component of values at a time, and only where its rules join rows through shared variables. Any other such group was derived again in full. Deriving from nothing was a procedure of its own, with one pass for rows, one for aggregates, and one for rules that invent. The research into what to improve next proposed one algebra instead: rows with integer weights, where a change adds and takes away candidates. It left one part open, since no source showed it for rules that invent. Two decisions had not taken it. derived-rows-follow-changes said counts cannot tell a row that recursion supports through itself from one that still holds. follow-a-component-at-a-time said weighted rows would replace the engine before they removed a special case.

**Decision.** Every derived row has a weight: the number of its candidates, each a fact or an answer of a rule's body that gives the row, and the row holds while its weight is above zero. Time is a column of the same rows: a candidate has a level, one above the highest level of the rows of its own group that its answer used, and a row is held from the least level one of its candidates has. A change to facts takes away the candidates that used a row a relation lost and adds the ones that use a row a relation gained, and the levels are settled lowest first. Deriving a group from nothing is the same work, for a change that adds every fact. The answers of a rule that invents are rows of a relation of their own, and each is asked at the end of the stage it is first held in whether a row held by then gives its head. Two values a key or an equality rule makes one are a pair, which is a row with candidates too, and a row that holds a value its class no longer writes ends at the level the pair is held from, is kept beside the rows that hold, and gives the row it became a candidate. An aggregate keeps the values of its candidates counted, and where it recurses a better value ends the row before it. A sum or a mean of numbers that are not all whole is added up in sort order. A fact that holds an unknown is followed through every group that invents, and every invariant is asked after it.

**Consequences.** Every group of relations is followed row by row, whatever its rules look like, except the two kinds whose reads are not known: one whose rule holds a function from the host, and one whose rule reads a changed relation through a schema. A group whose rules invent or make values one is no longer derived again, a component at a time or in full. With 100,000 people, giving one more pair of twins a mother a key makes one takes 9 milliseconds for 20 changes where it took 77, and no longer grows with the people. Adding a fact and asking one group's total takes 5 milliseconds for 20 changes where it took 17. Whether a row holds has many solutions when rows give each other, and the level it is held from has one, so a database that followed changes keeps for every row the very level and weights a database that derived nothing yet works out, which a property now checks. Deriving from nothing is slower: every path on a chain of 150 runs at 0.8 times the speed, shortest distances by an aggregate that recurses at 0.6, and 2,500 pairs of twins whose mothers a key makes one at 0.7. A rule that asks about a relation that changed is counted as things were and as they are, so asking a count that can be zero after a change runs at 0.7 times the speed. Building the model of this repository's history takes 31 seconds where it took 26. A database keeps more: for each derived row its candidates by level, and in a group that makes values one the rows that ended. After deriving every path among 100,000 nodes it holds 360 megabytes where it held 237, and after the twins 704 where it held 133. The engine is 832 lines larger, 6.3 percent: 14,083 lines of code where it had 13,251, with 47 more functions. The nine ways of deriving and following became one, and it is longer than the nine. A sum of numbers that are not whole can differ in its last digits from what it was, and no longer depends on the order facts were added in. A change that adds a fact which holds an unknown is refused where an equality rule would be broken, as a database that held the fact from the start refuses the rule.

**Alternatives considered.**

- Keep taking out what a change reaches and deriving it again. It takes out rows that still hold wherever rules recurse, needs a way of its own for each kind of rule, and could follow a group that invents only where its rules join rows through shared variables.
- Weights alone, with no level. Two rows that give each other keep each other's weight above zero when the fact under them goes.
- Keep every round's changes in a trace beside the rows, as DBSP does. The round is one number on a row and a count for each level, which is aggregate/min over a column, kept by counted candidates as every min is. A trace is a second store for what the rows can hold.
- Derive the component a change touches again. It is right only where an answer combines rows that share values, so a pattern, a computed value, a question, or goals that share no variable made the whole group derived again.
- Invent for every answer, and let keys make the extra unknowns one. It changes which unknown names a class of values in some programs, which a program can see.
- Add up a sum in the order its matches are found. The order depends on the order facts were added in and on the changes a database has seen, and counted candidates have no order.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `following-a-change-to-facts`: `candidates-by-level`. "Every derived row has a weight: the number of its candidates, each a fact or an answer of a rule's body that gives the row, and the row holds while its weight is above zero."
- Holds when Lion is run: `fact-holding-unknown-after-change` is `followed`. "A fact that holds an unknown is followed through every group that invents, and every invariant is asked after it."
- Stated, not checked by running Lion: `hundred-thousand-people-twenty-twins-then-mother-ms` is 9. "With 100,000 people, giving one more pair of twins a mother a key makes one takes 9 milliseconds for 20 changes where it took 77"
- Stated, not checked by running Lion: `hundred-thousand-facts-twenty-changes-then-one-total-ms` is 5. "Adding a fact and asking one group's total takes 5 milliseconds for 20 changes where it took 17"
- Stated, not checked by running Lion: `history-model-build-s` is 31. "Building the model of this repository's history takes 31 seconds where it took 26"
- Stated, not checked by running Lion: decided `rule-that-invents-on-change`: `weighted-rows`. "The answers of a rule that invents are rows of a relation of their own, and each is asked at the end of the stage it is first held in whether a row held by then gives its head."
- Stated, not checked by running Lion: decided `order-a-rule-head-sum-adds-in`: `sort-order`. "A sum or a mean of numbers that are not all whole is added up in sort order."
- Stated, not checked by running Lion: `keyed-invention-after-fact-change` is `followed`. "Every group of relations is followed row by row, whatever its rules look like, except the two kinds whose reads are not known: one whose rule holds a function from the host, and one whose rule reads a changed relation through a schema."
- Stated, not checked by running Lion: `equality-rule-group-after-fact-change` is `followed`. "Every group of relations is followed row by row, whatever its rules look like, except the two kinds whose reads are not known: one whose rule holds a function from the host, and one whose rule reads a changed relation through a schema."
- Stated, not checked by running Lion: `invention-joined-otherwise-after-fact-change` is `followed`. "Every group of relations is followed row by row, whatever its rules look like, except the two kinds whose reads are not known: one whose rule holds a function from the host, and one whose rule reads a changed relation through a schema."
- Holds when Lion is run: rule `unfollowed-relations-derived-again` holds. "Every group of relations is followed row by row, whatever its rules look like, except the two kinds whose reads are not known: one whose rule holds a function from the host, and one whose rule reads a changed relation through a schema."
- Holds when Lion is run: `merged-unknowns-after-retract` is `apart-again`. "Two values a key or an equality rule makes one are a pair, which is a row with candidates too, and a row that holds a value its class no longer writes ends at the level the pair is held from, is kept beside the rows that hold, and gives the row it became a candidate."
- Holds when Lion is run: `rule-head-sum-of-fractions` is `added-in-sort-order`. "A sum or a mean of numbers that are not all whole is added up in sort order."

<a id="unfollowable-relation-on-change"></a>

## unfollowable-relation-on-change

Now: `derive-again-and-compare-once-read`.

- 2026-11-17 `unfollowable-relation-on-change`: `derive-again-and-compare-once-read` over `forget-with-readers`, `always-derive-again`: "A relation that cannot be followed is derived again and compared with what it was, when something has read it since the last change; then the relations that read it are followed" (`every-change-is-followed.json`)

<a id="where-mutations-run"></a>

## where-mutations-run

Now: `copies-of-the-working-tree`.

- 2026-11-17 `where-mutations-run`: `copies-of-the-working-tree` over `the-working-tree`: "The mutation check breaks copies of the working tree, four at a time" (`every-change-is-followed.json`)

<a id="agent-instructions-layout"></a>

## agent-instructions-layout

Now: `index-with-guidelines`.

- 2026-11-17 `agent-instructions-layout`: `index-with-guidelines` over `one-file`, `imported-guidelines`: "`AGENTS.md` names every one with its main rule and when to read it" (`guidelines-folder.json`)

<a id="guidelines-folder"></a>

### AGENTS.md is a short index, and what each practice needs beyond its main rule is a guideline in `guidelines/`

Recorded 2026-11-17 in `history/notes/guidelines-folder.json`.

**Context.** `AGENTS.md` had grown to 533 lines, 510 of them before the documentation procedure was written into it: the goals, how to design a feature, the documentation procedure, the project record, the measuring tools, the testing rules, and code style with its Effect and React patterns. `CLAUDE.md` imports it, so an agent read all of it at the start of every task, whatever the task was, and a rule that mattered for the work at hand stood among hundreds of lines that did not.

**Decision.** `AGENTS.md` and `CLAUDE.md` stay under 200 lines each. `AGENTS.md` holds what every task needs: what Lion is, the goals of every change, the commands, the steps before a commit, and the completion proof. Each practice has a guideline in `guidelines/`, and `AGENTS.md` names every one with its main rule and when to read it. An agent reads a guideline in full before the work it covers.

**Consequences.** `AGENTS.md` went from 533 lines to 127. Its sections moved word for word into `guidelines/designing-features.md`, `documentation.md`, `recording-changes.md`, `measuring.md`, `testing.md`, `code-style.md`, and `patterns.md`, and `CLAUDE.md` names those files where it named sections of `AGENTS.md`. Each guideline is a source of the project record, so the 85 claims that quoted `AGENTS.md` quote the file their sentence is in now, and `bun run compare main --docs` runs the programs the guidelines show. A new practice gets a guideline and a line in `AGENTS.md`.

**Alternatives considered.**

- Keep every guideline in `AGENTS.md`. Every task pays for reading all of it, and a file that long is read less closely the longer it gets.
- Import each guideline into `CLAUDE.md` with `@`. An imported file is loaded with `CLAUDE.md`, so the agent would read as much as before.
- Put the guidelines under `docs/`. `docs/` is the published website, and the guidelines are for whoever works on Lion, not for its users.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `agent-instructions-layout`: `index-with-guidelines`. "`AGENTS.md` names every one with its main rule and when to read it"
- Holds when Lion is run: rule `agent-instructions-under-200-lines` holds. "`AGENTS.md` and `CLAUDE.md` stay under 200 lines each."
- Holds when Lion is run: rule `every-guideline-named-in-agents-md` holds. "Each practice has a guideline in `guidelines/`, and `AGENTS.md` names every one with its main rule and when to read it."
- Holds when Lion is run: `guidelines-folder` exists. "Each guideline is a source of the project record, so the 85 claims that quoted `AGENTS.md` quote the file their sentence is in now"

<a id="package-readme-source"></a>

## package-readme-source

Now: `written-from-readme`.

- 2026-11-17 `package-readme-source`: `written-from-readme` over `kept-by-hand`, `pointer-to-repository`: "The docs build, `bun run --cwd packages/site-runtime docs`, writes `packages/core/README.md` from `README.md`" (`package-readme.json`)

<a id="package-readme"></a>

### The README of `@lionlang/core` is written from the repository's README

Recorded 2026-11-17 in `history/notes/package-readme.json`.

**Context.** `packages/core/README.md` is the page npm shows for `@lionlang/core`. It was a copy of the repository's README kept by hand, and it had drifted: 78 lines of the sections the two share differed. It still said that every array is an expression and that every function takes a set number of arguments, it had no word of `number/fromString`, `string/join`, `string/split`, `string/slice`, `string/numbers`, `object/set`, `object/remove`, or of what `why` shows for a computed value, its list of packages named three of nine, and one of its links led to a folder on the author's machine.

**Decision.** The docs build, `bun run --cwd packages/site-runtime docs`, writes `packages/core/README.md` from `README.md`: its opening and the sections that describe the language, from Basic Usage to Host Interop, word for word. A link to a file of the repository, or to a section the page leaves out, is written as a full address, and what a fenced block or a code span holds is not touched. The page ends with a list of the sections it leaves out, each a link into the repository. The site-runtime tests fail when the file is not what the README gives.

**Consequences.** The package's page says what the README says, and a change to a language section is made once. The page no longer has its own Packages and Development sections, which were about the repository and out of date: it links to the repository's. The documentation procedure no longer asks for every edit to be made in both files. A property checks the page against a model of a README whose parts are known, and seven mutations of the writer are caught.

**Alternatives considered.**

- Keep the copy by hand and correct it now. It drifted while the procedure said to edit both files, so it would drift again.
- Make the package's page a short pointer to the repository's README. The page npm shows is where someone deciding whether to install the package reads what the language is.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `package-readme-source`: `written-from-readme`. "The docs build, `bun run --cwd packages/site-runtime docs`, writes `packages/core/README.md` from `README.md`"
- Holds when Lion is run: rule `package-readme-written-from-readme` holds. "The site-runtime tests fail when the file is not what the README gives."
- Holds when Lion is run: `package-readme-writer` exists. "its opening and the sections that describe the language, from Basic Usage to Host Interop, word for word"
- Stated, not checked by running Lion: rule `edit-both-readmes` is withdrawn. "The documentation procedure no longer asks for every edit to be made in both files."

<a id="ci-test-concurrency"></a>

## ci-test-concurrency

Now: `one-package-at-a-time`.

- 2026-11-17 `ci-test-concurrency`: `one-package-at-a-time` over `every-package-at-once`: "CI runs the tests with `bun run test --concurrency=1`, one package at a time, so a suite has the runner's cores to itself." (`ci-test-concurrency.json`)

<a id="ci-test-concurrency"></a>

### CI runs one package's tests at a time, and a test has two minutes in every package

Recorded 2026-11-17 in `history/notes/ci-test-concurrency.json`.

**Context.** Every CI run on `main` from the release of core 0.9.0 on 2026-11-13 to the release of core 0.12.0 on 2026-11-17 failed, five in a row, each on tests that timed out and none on a wrong result: properties of the skills in `packages/metrics`, then `why` on a computed figure and lattice aggregates in core, then existential rules, and two properties of the record at their own limit of 120 seconds. CI ran `turbo test`, which runs every package's suite at once, on a runner with four cores, and each suite starts a worker for every core. Core's suite, which takes 22 seconds on a developer's machine, took 315 seconds there, and a test that takes half a second passed its limit of five.

**Decision.** CI runs the tests with `bun run test --concurrency=1`, one package at a time, so a suite has the runner's cores to itself. Every package's `vitest.config.ts` gives a test 120 seconds, as the record's already did: a property runs generated inputs, so how long it takes depends on the machine, and a limit a slower machine passes says nothing about Lion.

**Consequences.** A test fails in CI for what it checks, not for how busy the runner is. A test that hangs is stopped after two minutes instead of five seconds. On a developer's machine `bun run test` still runs every package at once.

**Alternatives considered.**

- Give each test that timed out a longer limit of its own. A different test timed out on each run, so the next one would be a test nobody had raised yet.
- Run fewer inputs for each property in CI. The runs are what make a property catch the breaks `bun run mutate` lists, and CI is where a missed one is found.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `ci-test-concurrency`: `one-package-at-a-time`. "CI runs the tests with `bun run test --concurrency=1`, one package at a time, so a suite has the runner's cores to itself."
- Holds when Lion is run: rule `ci-tests-one-package-at-a-time` holds. "CI runs the tests with `bun run test --concurrency=1`, one package at a time"
- Holds when Lion is run: rule `test-time-limit-two-minutes` holds. "Every package's `vitest.config.ts` gives a test 120 seconds"

<a id="why-fact-not-holding"></a>

## why-fact-not-holding

Now: `absent-tree`.

- 2026-11-17 `why-fact-not-holding`: `absent-tree` over `null`: "`why` tells how a goal holds or why it does not, by one rule in which `not` changes sides." (`why-tells-absence.json`)

<a id="why-tells-absence"></a>

### `why` tells why a fact does not hold, and marks what is only assumed

Recorded 2026-11-17 in `history/notes/why-tells-absence.json`.

**Context.** `why` explained a fact that holds and returned `null` for one that does not, so the question asked most often of a rule, why a row is missing, had no answer. A goal under `not` showed as `absent` with nothing under it. Lion is closed-world, so a `not` over an unknown holds: ben's unknown mother is not known to be eve, and a rule that asks so derives a row from a guess. Nothing told such a row from one that holds whatever the unknown is. Independence-friendly logic gives one account of both: a proof is the verifier's strategy, a refutation is the falsifier's, `not` swaps the two, and a sentence neither player can win is not determined.

**Decision.** `why` tells how a goal holds or why it does not, by one rule in which `not` changes sides. A fact that does not hold is `{"absent": fact, "because": [way, ...]}`. A way is a rule whose head can give the fact, told once for each answer of its first goals that the next goal stops: the goals that held under `because`, and under `but` the goal that did not. A `not` stops a rule because what it denies holds, so its `but` is that fact or check. When a rule's whole body holds, its `but` is the row the rule gave instead. An absent relation call is explained in turn, once in a tree, and an `absent` premise of a fact that holds is explained the same way. `"assumed": true` marks what could change once an unknown is known: an absent goal that could come to hold, a check that computes with an unknown, and a row that combines matches when its rule's body reads one.

**Consequences.** It is a breaking change: `why` no longer returns `null` for a fact that does not hold, so a program that tested the result for `null` reads `absent` instead. Every `absent`, asked as it stands, is `false`, as every `check` is `true`. `["why", ["mother", "ben", "eve"]]` is marked `assumed` when ben's mother is unknown, and `["why", ["mother", "ada", "fay"]]` is not when ada's mother is eve. The mark is safe, not exact: a goal that is not marked cannot change, and one that is marked may still not. Where several rows fit a goal with a variable of its own, the row shown is the one that sorts first, and the answers a goal stops are sorted, so the ways of an absent fact do not depend on the order facts were added in. An unknown in a premise is written as its `some` form, which evaluates to the unknown; it was written as a quoted list. Known answers of rules that ask no question stay answers once the unknowns are known, which a property now tests.

**Alternatives considered.**

- Keep `null`, and add a second form for facts that do not hold. Two forms would split one question, and neither would explain the `absent` premise of a fact that holds.
- Refuse or warn about a `not` that reads a column an unknown can reach, when the rule is added. Most such rules give answers that hold whatever the unknown is. The mark says which answers do not, one at a time.
- A third truth value, so that a goal over an unknown is neither true nor false. It would undo the closed world a `not` rests on everywhere else, and every form that takes a boolean would need a third case.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `why-fact-not-holding`: `absent-tree`. "`why` tells how a goal holds or why it does not, by one rule in which `not` changes sides."
- Holds when Lion is run: `why-absence-reads-no-unknown` is `not-assumed`. "`["why", ["mother", "ada", "fay"]]` is not when ada's mother is eve"
- Holds when Lion is run: `why-matched-row-of-several` is `sorts-first`. "Where several rows fit a goal with a variable of its own, the row shown is the one that sorts first"
- Holds when Lion is run: `why-check-with-unknown-evaluated` is `true`. "An unknown in a premise is written as its `some` form, which evaluates to the unknown; it was written as a quoted list."
- Holds when Lion is run: rule `why-tells-both-sides` holds. "`why` tells how a goal holds or why it does not, by one rule in which `not` changes sides."
- Holds when Lion is run: `why-goal-not-holding` is `absent-tree`. "It is a breaking change: `why` no longer returns `null` for a fact that does not hold"
- Holds when Lion is run: `why-absent-evaluated` is `false`. "Every `absent`, asked as it stands, is `false`, as every `check` is `true`."
- Holds when Lion is run: `why-stopped-by-not` is `what-it-denies`. "A `not` stops a rule because what it denies holds, so its `but` is that fact or check."
- Holds when Lion is run: `why-rule-gave-another-row` is `row-explained`. "When a rule's whole body holds, its `but` is the row the rule gave instead."
- Holds when Lion is run: `why-absent-goal-repeated` is `told-once`. "An absent relation call is explained in turn, once in a tree"
- Holds when Lion is run: rule `why-marks-assumptions` holds. "`"assumed": true` marks what could change once an unknown is known"
- Holds when Lion is run: `why-absence-reads-unknown` is `assumed`. "`["why", ["mother", "ben", "eve"]]` is marked `assumed` when ben's mother is unknown"

<a id="why-derivation-shown"></a>

## why-derivation-shown

Now: `found-first-by-new-derivation`.

- 2026-11-17 `why-derivation-shown`: `found-first-by-new-derivation` over `first-kept`: "A row that several answers give is explained the way a database that derives it from the facts as they now are finds it first." (`why-tells-first-derivation.json`)

<a id="why-tells-first-derivation"></a>

### `why` tells the derivation a new database finds first

Recorded 2026-11-17 in `history/notes/why-tells-first-derivation.json`.

**Context.** A row that several answers give holds once, and `why` explained it by the answer the model kept: the first that gave it. Which answer came first depended on the order facts were added in, and on whether the database had followed a change to its facts through rows it derived before, or derived them from the facts as they now are. After `["fact", ["link", 0, 4]]`, a database that had already derived `["path", 0, 4]` through `["path", 0, 1]` kept explaining it that way, while a new database with the same three facts explained it by the new link. The guidelines ask that a database which followed changes and one which derives from the facts as they now are behave the same, so the properties compared `why` across histories only without what each goal rests on.

**Decision.** A row that several answers give is explained the way a database that derives it from the facts as they now are finds it first. Rules run in the order they were added, round after round from the facts up, and of the answers of the first rule that gives the row, the least explains it, comparing the values its body binds in the order it binds them. An aggregated row tells its matches in that order, and `min`, `max`, and `shortest` explain the least of the matches that give their value. A group of relations that a change to facts was followed through forgets how its rows came about, and the first `why` that needs them derives the group again beside the model.

**Consequences.** `why` gives the same tree, down to what each goal rests on, whatever order the facts were added in, and in a database that followed changes to its facts as in one that derived from the facts as they now are. A path is explained by its shortest chain of edges, the one that takes the least node at each step: once `["edge", "a", "c"]` is added, `["why", ["path", "a", "c"]]` rests on that edge. The matches of an aggregated row are listed in the order of their answers, not the order they were found in. Following a change through derived rows no longer keeps their derivations up to date, so the first `why` after such a change derives the group it asks about once more. The properties compare whole trees, and the helper that left out what goals rest on is gone.

**Alternatives considered.**

- Keep the first answer the model happened to find. Which answer that is depends on the order facts were added in and on what the database derived before a change, so two databases with the same facts and rules explain one row two ways.
- Keep every answer that gives a row, and show them all. A recursive row can rest on more ways than there are rows, and a reader follows one way down to the facts.
- Keep the chosen derivation up to date as each change is followed. A change that gives a row a shorter way changes the way of every row derived through it, which takes the rounds of a new derivation again. Every change would pay for what only `why` reads.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `why-derivation-shown`: `found-first-by-new-derivation`. "A row that several answers give is explained the way a database that derives it from the facts as they now are finds it first."
- Holds when Lion is run: rule `why-tells-derivation-found-first` holds. "A row that several answers give is explained the way a database that derives it from the facts as they now are finds it first. Rules run in the order they were added, round after round from the facts up, and of the answers of the first rule that gives the row, the least explains it, comparing the values its body binds in the order it binds them."
- Holds when Lion is run: `why-row-after-shorter-way` is `shorter-way`. "A path is explained by its shortest chain of edges, the one that takes the least node at each step: once `["edge", "a", "c"]` is added, `["why", ["path", "a", "c"]]` rests on that edge."
- Holds when Lion is run: `why-row-of-tied-answers` is `least-answer`. "Rules run in the order they were added, round after round from the facts up, and of the answers of the first rule that gives the row, the least explains it, comparing the values its body binds in the order it binds them."
- Holds when Lion is run: `why-aggregated-matches-order` is `answer-order`. "The matches of an aggregated row are listed in the order of their answers, not the order they were found in."
- Stated, not checked by running Lion: `why-derives-followed-group-again` exists. "A group of relations that a change to facts was followed through forgets how its rows came about, and the first `why` that needs them derives the group again beside the model."

<a id="reasoning-direction-record-across-scores"></a>

## reasoning-direction-record-across-scores

Now: `carried-list`.

- 2026-11-17 `reasoning-direction-record-across-scores`: `carried-list` over `patience-per-score`, `setting-field`: "`carried` lists each direction that has experiments, with each score that none of them ran in a version with an earlier version to beat." (`direction-record-speaks-for-its-scores.json`)

<a id="direction-record-speaks-for-its-scores"></a>

### A direction's record says nothing about a score none of its experiments ran with an earlier version to beat

Recorded 2026-11-17 in `history/notes/direction-record-speaks-for-its-scores.json`.

**Context.** The same study continued a loop after the model or the benchmark changed, and found that a harness tuned under one model can start below the untouched one under another, so what paid off before has to be judged again. In the reasoning skill a score's question already holds what makes two runs comparable, so a new model or benchmark is another score, and its runs are never compared with the old ones. A direction's payoffs, misses, and patience were counted over every score together, so nothing told a direction that had been judged on a score from one whose record came only from another.

**Decision.** `carried` lists each direction that has experiments, with each score that none of them ran in a version with an earlier version to beat. A new model, benchmark, machine, or budget stays what it was, another score, and takes no word of its own. A carried direction is judged on the new score by running that score on the version before its experiment and on the experiment's version, since a run speaks for the version whose files it ran on, whenever it was made. Patience is counted as before, over every score.

**Consequences.** The standing questions list the directions whose record is only carried over to a score, with their record. After the score is run on the earlier versions, `improved` and `paid_off` say whether each change helps there, and the direction is carried no longer. A direction set aside under the old score stays set aside; when it is carried, its misses were all on another score, which the agent can take as a reason to try it once more. A version whose files cannot be put back cannot be run again, so the skill says to commit each experiment.

**Alternatives considered.**

- Count patience for each score apart, so a direction set aside under one model is live again under another. Directions and the research skill's leads share one rule for when to stop, and patience is a budget on the idea; the carried list tells the agent the same thing without a second way of counting.
- A setting field on scores or observations, naming the model and the benchmark. The score's question already holds what makes two runs comparable; a second place for it could disagree with the first.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `reasoning-direction-record-across-scores`: `carried-list`. "`carried` lists each direction that has experiments, with each score that none of them ran in a version with an earlier version to beat."
- Holds when Lion is run: rule `direction-record-speaks-for-its-scores` holds. "`carried` lists each direction that has experiments, with each score that none of them ran in a version with an earlier version to beat."
- Holds when Lion is run: `reasoning-direction-on-unrun-score` is `carried`. "`carried` lists each direction that has experiments, with each score that none of them ran in a version with an earlier version to beat."
- Holds when Lion is run: `reasoning-carried-direction-after-earlier-run` is `judged`. "After the score is run on the earlier versions, `improved` and `paid_off` say whether each change helps there, and the direction is carried no longer."
- Holds when Lion is run: `reasoning-patience-across-scores` is `counted-over-every-score`. "Patience is counted as before, over every score."
- Stated, not checked by running Lion: `reasoning-carried` exists. "`carried` lists each direction that has experiments"

<a id="reasoning-experiment-expectation-judging"></a>

## reasoning-experiment-expectation-judging

Now: `its-own-version`.

- 2026-11-17 `reasoning-experiment-expectation-judging`: `its-own-version` over `from-its-version-on`, `attempt-notes`, `predictions-on-the-direction`: "it is judged in the version it was formed in and no other" (`experiment-expectation-in-its-version.json`)

<a id="experiment-expectation-in-its-version"></a>

### What an experiment was expected to do is a belief that tries its direction, judged in the version it was formed in and no other

Recorded 2026-11-17 in `history/notes/experiment-expectation-in-its-version.json`.

**Context.** A study of agents that improve their own harness (Self-Improvement Memory, arXiv 2611.18856) found that carrying a record of each problem, the edits tried for it, what each edit was predicted to fix, and what it did fix lets a later run improve further than carrying the harness alone, and that carrying the diagnoses without their evidence does not reliably help. The reasoning skill held the parts of such a record, problems, beliefs that predict, directions, and experiments, with nothing joining them: a direction did not say which problem it was for, and an experiment recorded its score and not what it was expected to do. An expectation written as a plain belief was also judged by every version from its own on, so putting the files back after an experiment contradicted an expectation that the experiment itself had borne out.

**Decision.** A belief may say which direction it `tries`, as an observation does. Such a belief is what one experiment of the direction was expected to do, and it is judged in the version it was formed in and no other. Where it predicts a problem's question otherwise than the problem shows, that experiment `targets` the problem; the problem is `fixed` there when the version answers as predicted, and `unfixed` when it answers otherwise. A direction `addresses` the problems its notes list and the problems its experiments target. Every other belief is judged as before.

**Consequences.** What an attempt was predicted to fix and what it fixed are derived from a belief's predictions, with no second kind of note, so `contradicted`, `borne_out`, `untested`, and `why` apply to them unchanged. The standing questions list what each experiment was expected to fix and whether it did, and the problems that still show though every direction addressing them is set aside. An expectation recorded before the change is judged in the unchanged project, where every fix it predicts comes out not fixed, so the skill says to make the change, then record the belief, then run.

**Alternatives considered.**

- A note of its own for an attempt, with lists of the tasks predicted, fixed, and missed, as the study's record has. An expectation about a change is already a belief with predictions; a second shape for it would need its own rules for which versions judge it, and `why` and the standing questions about beliefs would not see it.
- Predictions on the direction itself. A direction is recorded once and tried many times, so a prediction added later would judge the experiments made before it, after the fact.
- Keep judging it by every version from its own on. Putting the files back after a miss, or making the next experiment, contradicted an expectation the experiment had borne out.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `reasoning-experiment-expectation-judging`: `its-own-version`. "it is judged in the version it was formed in and no other"
- Stated, not checked by running Lion: `reasoning-fixed` exists. "the problem is `fixed` there when the version answers as predicted"
- Stated, not checked by running Lion: `reasoning-unfixed` exists. "`unfixed` when it answers otherwise"
- Holds when Lion is run: rule `experiment-expectation-in-its-version` holds. "Such a belief is what one experiment of the direction was expected to do, and it is judged in the version it was formed in and no other. Where it predicts a problem's question otherwise than the problem shows, that experiment `targets` the problem; the problem is `fixed` there when the version answers as predicted, and `unfixed` when it answers otherwise."
- Holds when Lion is run: rule `beliefs-judged-from-their-version` holds. "Every other belief is judged as before."
- Holds when Lion is run: `reasoning-expectation-after-files-put-back` is `still-borne-out`. "putting the files back after an experiment contradicted an expectation that the experiment itself had borne out"
- Holds when Lion is run: `reasoning-experiment-predicted-fixes` is `fixed-or-unfixed-by-its-version`. "the problem is `fixed` there when the version answers as predicted, and `unfixed` when it answers otherwise"
- Holds when Lion is run: `reasoning-direction-addresses` is `listed-and-targeted`. "A direction `addresses` the problems its notes list and the problems its experiments target."
- Stated, not checked by running Lion: `reasoning-belief-tries` exists. "A belief may say which direction it `tries`, as an observation does."
- Stated, not checked by running Lion: `reasoning-direction-addresses` exists. "A direction `addresses` the problems its notes list and the problems its experiments target."
- Stated, not checked by running Lion: `reasoning-targets` exists. "that experiment `targets` the problem"

<a id="merge-survivor"></a>

## merge-survivor

Now: `least-member-fewest-nested-then-first-sorted`.

- 2026-11-18 `merge-survivor`: `least-member-fewest-nested-then-first-sorted` over `pairwise-describes-then-first-sorted`, `first-sorted-alone`: "Each class of values a key or an equality rule makes one is written as its least member, by one order" (`least-member-survives-a-merge.json`)

<a id="least-member-survives-a-merge"></a>

### Values a key or an equality rule makes one are written as their least member

Recorded 2026-11-18 in `history/notes/least-member-survives-a-merge.json`.

**Context.** When a key or an equality rule made two values one, Lion kept one of them by a rule applied to each pair as the pair was found: a given value stayed, else the unknown the other describes, else the one that sorts first. That rule is not transitive. Of the mothers of ben and cy, and an unknown that describes cy's mother and sorts before both, cy's mother beats the unknown that describes her, the unknown beats ben's mother by sorting first, and ben's mother beats cy's by sorting first. So which value a class kept depended on the order its pairs were found, and one program with its two equality rules swapped gave different answers, although the documentation said the result does not depend on the order rules or facts were added in. Following changes to facts one row at a time, rather than deriving a group again, also needs which value is kept to depend only on the values made one.

**Decision.** Each class of values a key or an equality rule makes one is written as its least member, by one order: a value the group did not invent, else the unknown that nests the fewest unknowns, else the one that sorts first. An unknown nests fewer unknowns than any unknown that describes it, so no unknown takes a value that describes it, without an exception to the order.

**Consequences.** Which value a class keeps depends only on the class, so it does not depend on the order rules or facts were added in, the order equality rules are written in, or the order pairs are found in. A program whose classes hold unknowns at different depths may keep another unknown than before, with the same rows and the same values shared: of 342 random programs that make unknowns one, 14 named a class with another unknown. Twins whose mothers are both invented still share the mother that sorts first.

**Alternatives considered.**

- Keep the pairwise rule, and apply pairs in a fixed order. The kept value would still depend on that order, which a database that follows its changes cannot keep, since changes come in any order.
- Order unknowns by how they sort alone, with no exception for one that describes another. An unknown could then take a value that describes it, which is a value that holds itself.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `merge-survivor`: `least-member-fewest-nested-then-first-sorted`. "Each class of values a key or an equality rule makes one is written as its least member, by one order"
- Holds when Lion is run: rule `least-member-survives-a-merge` holds. "a value the group did not invent, else the unknown that nests the fewest unknowns, else the one that sorts first"
- Holds when Lion is run: `equality-rule-two-invented-unknowns` is `fewest-nested-then-first-sorted`. "a value the group did not invent, else the unknown that nests the fewest unknowns, else the one that sorts first"
- Holds when Lion is run: `equality-rules-order` is `independent`. "Which value a class keeps depends only on the class, so it does not depend on the order rules or facts were added in, the order equality rules are written in, or the order pairs are found in"

<a id="research-layout"></a>

## research-layout

Now: `one-shared-model`.

- 2026-11-18 `research-layout`: `one-shared-model` over `folder-per-run`, `ignored-out-folder`: "Every research run adds to one Lion model in `research/`." (`research-compounds.json`)

<a id="research-compounds"></a>

### Research runs add to one shared Lion model in `research/`, committed with its sources and the programs that prove its conclusions

Recorded 2026-11-18 in `history/notes/research-compounds.json`.

**Context.** Research runs with the lion-research skill kept each run in its own folder under the git-ignored `out/`. The run on what Lion should improve next (2026-11-17) and the run on separation logic (2026-11-18) each recorded what Lion has, from its docs and from programs run on it, under names of their own. The second run could not query the first, and neither was kept: a removed worktree takes `out/` with it. The programs that checked an inference, such as the model of a record split run over every small case, lived beside the model and were lost with it.

**Decision.** Every research run adds to one Lion model in `research/`. Its steps, notes, sources, probes, standing checks, and each run's report and page plan are committed. A run starts from what the model holds, reuses its names for features, techniques, sources, and candidates, and gives its own ids a prefix. What Lion does is a claim quoting a sentence of its docs or the output of a program in `research/probes/`, saved as a source by `research/probes/run.mjs`, and each conclusion is derived by a rule. When Lion changes, the probes run again under a new source id, and the publisher's latest word replaces its earlier one.

**Consequences.** The separation-logic run is the first run in `research/`. Its frame was split into the shared frame `steps/01-frame.src.json`, which holds the kinds of statement and the rules that judge an idea for Lion, and its own step `02-sl-frame.json`, which holds its assumptions. Its claim, lead, and assumption ids start with `sl-`. `guidelines/researching.md` states the practice, `AGENTS.md` and `CLAUDE.md` name it, and the skill's `SKILL.md` says to add a run to a model the project already keeps. `model.json` and each run's built page are not committed: the replay builds them.

**Alternatives considered.**

- A folder per run, each its own model. Runs cannot ask one another, name the same feature differently, and keep two copies of what Lion does that drift apart.
- Keep research under the git-ignored out/. The evidence and the programs behind a conclusion are lost with the worktree, and the next run starts from nothing.
- Commit model.json beside the steps. It is built from the steps, as the project record's model is, and a copy would go stale the first time a step changed.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `research-layout`: `one-shared-model`. "Every research run adds to one Lion model in `research/`."
- Holds when Lion is run: rule `research-runs-extend-shared-model` holds. "A run starts from what the model holds, reuses its names for features, techniques, sources, and candidates, and gives its own ids a prefix."
- Holds when Lion is run: `research-probes-runner` exists. "What Lion does is a claim quoting a sentence of its docs or the output of a program in `research/probes/`, saved as a source by `research/probes/run.mjs`, and each conclusion is derived by a rule."
- Holds when Lion is run: `researching-guideline` exists. "`guidelines/researching.md` states the practice, `AGENTS.md` and `CLAUDE.md` name it, and the skill's `SKILL.md` says to add a run to a model the project already keeps."
- Holds when Lion is run: `research-extends-existing-model` is `true`. "`guidelines/researching.md` states the practice, `AGENTS.md` and `CLAUDE.md` name it, and the skill's `SKILL.md` says to add a run to a model the project already keeps."
- Holds when Lion is run: `separation-logic-research` exists. "The separation-logic run is the first run in `research/`."

<a id="compiled-code-lifetime"></a>

## compiled-code-lifetime

Now: `kept-by-lambda`.

- 2026-11-18 `compiled-code-lifetime`: `kept-by-lambda` over `cache-by-expression`: "A lambda's body is compiled the first time the lambda is called and kept with the lambda; nothing else keeps compiled code, and the forms that read or change the logic database evaluate their parts as they run." (`compiled-evaluation.json`)

<a id="deep-calls"></a>

## deep-calls

Now: `unwind-to-run-loop`.

- 2026-11-18 `deep-calls`: `unwind-to-run-loop` over `continuation-passing`, `generators`, `trampoline-per-tail-call`: "A call between Lion functions uses the JavaScript stack, and a call more than 100 calls deep starts again at the bottom of the stack, in Effect's run loop." (`compiled-evaluation.json`)

<a id="scope-bindings-store"></a>

## scope-bindings-store

Now: `map`.

- 2026-11-18 `scope-bindings-store`: `map` over `ref`: "A scope holds its bindings in a `Map` that compiled code reads and writes right away." (`compiled-evaluation.json`)

<a id="rest-of-a-record"></a>

## rest-of-a-record

Now: `schema-open-second-argument`.

- 2026-11-18 `rest-of-a-record`: `schema-open-second-argument` over `reserved-key`, `open-by-default`, `allof-skips-keys`: "On its own, a record or list of schemas leaves nothing; `["schema/open", record]` leaves anything; `["schema/open", record, rest]` leaves what fits `rest`." (`rest-of-a-record.json`)

<a id="rest-of-a-record"></a>

### What a record or list of schemas leaves over is its rest, and `schema/open` takes a schema for it

Recorded 2026-11-18 in `history/notes/rest-of-a-record.json`.

**Context.** A record schema was exact and `schema/open` let other keys be, with nothing between: a pattern could not bind the keys it did not name, a list pattern could not take the items after its first ones, and two exact record schemas could not be combined, since `schema/allOf` asks a record to have only the keys of each at once. The research run on separation logic (`research/runs/separation-logic/`) found the same split in its separating conjunction, where a heap is a finite map and P ∗ Q splits it into disjoint parts, and in Racket's `hash` pattern, closed by default, with `#:open` and `#:rest`. JSON Schema met the composition problem and added `unevaluatedProperties` in draft 2019-09. Lion's own lion-research core computed a record's rest by hand with `object/remove`.

**Decision.** A record of schemas names some keys of a value, and a list of schemas its first items. What it leaves over is the rest: the record of the other keys, or the list of the items after. On its own, a record or list of schemas leaves nothing; `["schema/open", record]` leaves anything; `["schema/open", record, rest]` leaves what fits `rest`. A key the record names is never part of the rest, so `["schema/open", a, b]` of two records of schemas with no key in common is the one exact schema with the keys of both, and a variable as the rest binds the rest in a pattern.

**Consequences.** `schema/open` takes one or two arguments, and a list of schemas as well as a record. `fit.ts` checks a record and a list by one rule, the rest's schema in place of the flag that said whether a record was open. A problem in the rest is shown where it stands in the value, and the rest as a whole that does not fit is the value not fitting the `schema/open` schema. A call of `schema/open` around a known record and a variable for the rest is a pattern, so it binds in a relation call and in `schema/fits?`, in rules and goal-directed queries alike. The model of schemas in `logic/tests/shapes.ts` generates rests for records and lists, so every property of schemas and patterns covers them.

**Alternatives considered.**

- A new form, such as `schema/rest` or a reserved key like `"..."` in a record. A reserved key takes a string that JSON data may use, and a new name adds a word for what `schema/open` already means: the keys a record leaves to something else.
- Make records open by default, as Elixir's map patterns and JSON Schema's objects are. Lion's records were made exact so that what a pattern binds does not depend on goal order, and Racket's `hash` pattern is exact by default too.
- Fix `schema/allOf` to let each record skip the keys of the others. `schema/allOf` means that a value fits every schema on its own, everywhere else; changing it for records alone would be a special case, which `unevaluatedProperties` shows JSON Schema needed a new keyword to avoid.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `rest-of-a-record`: `schema-open-second-argument`. "On its own, a record or list of schemas leaves nothing; `["schema/open", record]` leaves anything; `["schema/open", record, rest]` leaves what fits `rest`."
- Holds when Lion is run: rule `rest-of-a-record-or-list` holds. "A record of schemas names some keys of a value, and a list of schemas its first items. What it leaves over is the rest: the record of the other keys, or the list of the items after."
- Holds when Lion is run: `schema-open-rest` exists. "`schema/open` takes one or two arguments, and a list of schemas as well as a record."
- Holds when Lion is run: `schema-open-composes-exact-schemas` is `fits`. "A key the record names is never part of the rest, so `["schema/open", a, b]` of two records of schemas with no key in common is the one exact schema with the keys of both, and a variable as the rest binds the rest in a pattern."
- Holds when Lion is run: `schema-open-rest-binds` is `the-other-keys`. "A key the record names is never part of the rest, so `["schema/open", a, b]` of two records of schemas with no key in common is the one exact schema with the keys of both, and a variable as the rest binds the rest in a pattern."
- Holds when Lion is run: `schema-open-list-rest` is `the-other-items`. "What it leaves over is the rest: the record of the other keys, or the list of the items after."

<a id="library-argument-checks"></a>

## library-argument-checks

Now: `guard-then-decoder`.

- 2026-11-18 `library-argument-checks`: `guard-then-decoder` over `decoder-every-call`, `effect-jit-compiler`, `hand-written-checks`: "Each schema a library function checks its arguments with is compiled, once, into a guard: a plain JavaScript test that is true for exactly the values the schema's decoder accepts." (`library-argument-guards.json`)

<a id="library-argument-guards"></a>

### A library function passes arguments of the right kinds through a guard compiled from its schemas, and runs the decoder only on the others

Recorded 2026-11-18 in `history/notes/library-argument-guards.json`.

**Context.** Once Lion compiled expressions to direct-style closures, checking the arguments of library functions was most of what plain arithmetic cost. Each call of `number/add`, `number/subtract`, or `number/lessThan` ran Effect Schema's decoder over its list of arguments, which goes through the parser's general machinery and builds a new list even when every argument is a number. On fib(24) through a recursive lambda, the parser was about a quarter of the time, and the same program took about 45 ms with unchecked JavaScript arithmetic and 75 ms with the library.

**Decision.** Each schema a library function checks its arguments with is compiled, once, into a guard: a plain JavaScript test that is true for exactly the values the schema's decoder accepts. A schema gets a guard when its decoder gives back the value it was given: strings, numbers, booleans, anything, and lists of those, each with any checks of its own, and nothing that transforms. Arguments the guard accepts go to the function as they are, and any others go through the decoder, so every error and every message is the decoder's, as before. A check that throws makes the guard say no, and the decoder reports what it threw. A schema with no guard, such as a record, which the decoder copies key by key, or a schema that transforms, is decoded on every call, as before. `over` also takes the fewest arguments a call may give, so the functions whose last argument may be left out, `array/slice`, `string/slice`, `string/join`, `string/numbers`, `number/toString`, and `number/fromString`, are built with it like the rest.

**Consequences.** fib(17) through a recursive lambda takes 2.2 ms instead of 3.8 ms, and fib(24) about 54 ms instead of 75 ms, where unchecked arithmetic takes about 45 ms. `array/map` and `array/reduce` over 20,000 items run 1.1 to 1.2 times as fast, and rules, aggregates, and questions that call library functions up to 1.3 times; benchmarks that call none moved by no more than the noise between runs. A list whose items may be anything, which every `array` function takes, is checked without looking at its items, where the decoder copied it. No result, error, or message changed: the 89 programs the docs show and 40 calls with arguments of right and wrong kinds give what they gave before. The core grew by 67 lines of code, 0.6 percent: the guard is 67 lines, and building the six functions whose last argument may be left out on `over` paid for the rest. `decode(schema)` still gives the decoded value, and takes `then` to go on from it.

**Alternatives considered.**

- Turn on Effect's own schema compiler, `effect/schema/SchemaJITCompiler`. It switches compiled parsing on for every schema in the host's process, it is marked unstable, it writes code with `new Function`, which a page's content security policy may forbid, and fib(24) took 63 ms with it, against 54 ms with the guard.
- Check with `Schema.is`. It runs the same parser and then runs its result with `Effect.runSyncExit`, so it costs as much as decoding.
- Write each library function's check by hand, such as `typeof a === "number"`. What a function takes would be written twice, in its schema and in its check, and the two could drift apart; a guard compiled from the schema cannot.
- Let the guard give a finished Effect of the value, and leave `over` as it was. That made an Exit and bound it on every call, and fib(24) took 55 ms where going on from the guard directly took 50 ms.
- Give records a guard too. The decoder rebuilds a record key by key, and a struct drops the keys it does not declare, so a record's guard would need rules of its own to give the same value, and no record function is in a hot loop.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `library-argument-checks`: `guard-then-decoder`. "Each schema a library function checks its arguments with is compiled, once, into a guard: a plain JavaScript test that is true for exactly the values the schema's decoder accepts."
- Holds when Lion is run: rule `library-argument-errors-are-the-decoders` holds. "Arguments the guard accepts go to the function as they are, and any others go through the decoder, so every error and every message is the decoder's, as before."
- Holds when Lion is run: `guardOf` exists. "Each schema a library function checks its arguments with is compiled, once, into a guard"
- Stated, not checked by running Lion: `fib-17-lambda-ms` is 2.2. "fib(17) through a recursive lambda takes 2.2 ms instead of 3.8 ms"
- Stated, not checked by running Lion: `fib-24-lambda-ms` is 54. "fib(24) about 54 ms instead of 75 ms, where unchecked arithmetic takes about 45 ms"
- Stated, not checked by running Lion: `core-code-lines-added` is 67. "The core grew by 67 lines of code, 0.6 percent"

<a id="merging-what-a-key-gets"></a>

## merging-what-a-key-gets

Now: `any-aggregate-merge`.

- 2026-11-18 `merging-what-a-key-gets`: `lattice-merge-option` over `facts-for-every-aggregate`, `written-merge-function`, `merge-on-write`: "A keyed relation can declare `"merge"`: for columns outside the key, the lattice aggregate that joins the values a key gets, `aggregate/min`, `aggregate/max`, `aggregate/shortest`, or `aggregate/union`." (`merging-what-a-key-gets.json`)
- 2026-11-19 `merging-what-a-key-gets`: `any-aggregate-merge` over `lattice-merge-option`, `written-merge-function`, `merge-on-write`, was `lattice-merge-option`: "A merge takes any aggregate, `aggregate/sum` and `aggregate/count` among them; only a lattice aggregate can go through recursion." (`one-relation-model.json`)

<a id="merging-what-a-key-gets"></a>

### A keyed relation can merge what a key gets: each merged column joins its candidates with a lattice aggregate, and facts are candidates too

Recorded 2026-11-18 in `history/notes/merging-what-a-key-gets.json`.

**Context.** A keyed relation held one row per key by agreement alone: a fact replaced the row its key had, and two different rows that rules gave one key were an error. Combining the values a key gets took a second relation and a rule that aggregated into it, and that relation could not have facts, so a value known as a fact and values derived by rules could not meet in one place. The research run on separation logic (`research/runs/separation-logic/`) found the same split in Iris's resource algebras: values that combine, a check of which combinations are valid, and a unit. Lion's keyed rules are the agreement algebra, where equal values combine and different ones are invalid, and its lattice aggregates are algebras where every combination is valid. Lion's earlier design for incremental maintenance (`shared-algebra.md`, 2026-11-18) planned to make a key's columns folds over its candidates, with facts as candidates.

**Decision.** A keyed relation can declare `"merge"`: for columns outside the key, the lattice aggregate that joins the values a key gets, `aggregate/min`, `aggregate/max`, `aggregate/shortest`, or `aggregate/union`. Every row a key gets is then a candidate, from a fact or a rule alike, and the key holds one row whose merged columns join the candidates' values. A column the merge does not name must agree, as for any key. A fact of such a relation never replaces another, and `retract` takes it back. A rule's head gives a merged column plainly, and the relation joins it, so a relation that merges is an aggregated relation whose facts are candidates too.

**Consequences.** The relation form takes the option `"merge"`, written in snapshots beside the key. The relation's declaration adds a rule that reads its facts as candidates, under the name the goal-directed rewrite already uses for a relation's own facts; a snapshot writes the declaration, not the rule, and `why` tells a fact that won as given, with the declaration as its rule. Two rows of a keyed aggregated relation that differ in a column that does not merge are now an error, as two rows rules give one key always were. `aggregate/sum`, `aggregate/count`, and the other aggregates that add up a rule's matches do not merge, since a fact is not a match: a relation that aggregates with them still cannot have facts.

**Alternatives considered.**

- Let any aggregated relation take facts as candidates. A sum or count adds up a rule's matches, and a fact is not one: with facts kept as a set, two equal facts would count once. A lattice join gives the same result whatever is repeated.
- A merge function the program writes, as egglog's `:merge`. Lion could not check that a written function is associative, commutative, and idempotent, and without that the row a key holds would depend on the order candidates come in, against the guarantee that a program has one answer.
- Combine facts when they are written, as an upsert that keeps the better value. The candidates would be lost: `retract` could not take one back, and the rows rules give could not meet the facts.

**What it asserts, checked.**

- Replaced by a later word: decided `merging-what-a-key-gets`: `lattice-merge-option`. "A keyed relation can declare `"merge"`: for columns outside the key, the lattice aggregate that joins the values a key gets, `aggregate/min`, `aggregate/max`, `aggregate/shortest`, or `aggregate/union`."
- Holds when Lion is run: rule `a-key-holds-the-join-of-its-candidates` holds. "Every row a key gets is then a candidate, from a fact or a rule alike, and the key holds one row whose merged columns join the candidates' values. A column the merge does not name must agree, as for any key."
- Holds when Lion is run: `relation-merge-option` exists. "A keyed relation can declare `"merge"`: for columns outside the key, the lattice aggregate that joins the values a key gets, `aggregate/min`, `aggregate/max`, `aggregate/shortest`, or `aggregate/union`."
- Holds when Lion is run: `merge-joins-facts-and-rules` is `join`. "Every row a key gets is then a candidate, from a fact or a rule alike, and the key holds one row whose merged columns join the candidates' values."
- Holds when Lion is run: `merge-fact-retract` is `candidate-removed`. "A fact of such a relation never replaces another, and `retract` takes it back."
- Holds when Lion is run: `keyed-aggregated-rows-differ` is `error`. "Two rows of a keyed aggregated relation that differ in a column that does not merge are now an error, as two rows rules give one key always were."

<a id="one-relation-model"></a>

### A relation is a key and how its candidates combine: rules that aggregate merge as a declared merge does, a merge takes any aggregate, and retract takes rules and invariants back

Recorded 2026-11-19 in `history/notes/one-relation-model.json`.

**Context.** A key meant different things by where rows came from: a fact replaced the fact with its key, two rule rows with one key were an error, a declared merge joined candidates, and rules that aggregate grouped matches by the other columns of their head. A relation that rules aggregated into could not have facts (`"total" is computed by aggregate rules, so it cannot have facts.`), one with facts could not take an aggregating rule, and a rule with a plain head beside an aggregating one failed (`Every rule for "total" must aggregate the same columns in the same way`). A merge took only lattice aggregates, since a fact is not a match to add up. And no rule or invariant could be taken back. Since rows carry weights, the engine counts every candidate of a row once, a fact or a rule's match, so an aggregate of a key's candidates no longer depends on the order or the source they come in.

**Decision.** A relation whose rules aggregate merges what each key gets with those aggregates, as one that declares a merge does: the other columns of the head are the key, and every fact of the relation and every rule with a plain head for it gives a candidate, whatever order they come in. Every rule that aggregates into a relation must still aggregate the same columns in the same way. A merge takes any aggregate, `aggregate/sum` and `aggregate/count` among them; only a lattice aggregate can go through recursion. A `rule` or `invariant` form inside `retract`, written as it was added, takes that rule or invariant back, and the relations whose rules changed are derived again.

**Consequences.** Two restrictions and their messages are gone, and the rule that every rule for an aggregated relation aggregates alike now concerns only rules that aggregate. A fact of a relation whose rules aggregate is one candidate, as a match is, so two equal facts are one fact, as two equal matches are one match. Whether a fact replaces the fact its key has is still the relation's declaration's to say, so what a fact form keeps never depends on the rules there are when it comes; the property that found this in a first version checks it in every order. `why not` leaves a relation's facts out of the ways a row could be derived, also where a merge reads them. Properties in `logic/tests/candidates.test.ts` check the candidates against a plain model in every order, with and without a declared merge, through a snapshot, and that taking a rule or invariant back leaves what never adding it gives. Measured against main, with the names change before it: 15,054 code lines where main has 14,438, of which this change adds 211, and 182 messages where the names change left 183. Every workload of `bun run scale` grows as it did, at most as the facts do; at 100,000 facts the times read 0.83 to 1.08 of main's while another process loaded the machine.

**Alternatives considered.**

- Keep facts out of relations that rules aggregate into. It made a relation's rules decide whether it can have facts, and the order rules and facts came in decide which one failed; the weights engine now counts each candidate, so nothing needs the restriction.
- Make every key a function with a merge function, as egglog does, and unknowns its union-find. Lion already holds the pieces as keys, merges, and least-member classes; the engine's one model of weighted rows carries them, and a written merge function could not be checked to be order-independent.
- Take a rule back by a name. Rules have no names; the form a snapshot writes already identifies a rule, as adding one twice shows.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `aggregated-relation-candidates`: `merge-from-rules`. "A relation whose rules aggregate merges what each key gets with those aggregates, as one that declares a merge does: the other columns of the head are the key, and every fact of the relation and every rule with a plain head for it gives a candidate, whatever order they come in."
- Holds when Lion is run: `aggregated-relation-facts` is `candidate`. "A relation whose rules aggregate merges what each key gets with those aggregates, as one that declares a merge does: the other columns of the head are the key, and every fact of the relation and every rule with a plain head for it gives a candidate, whatever order they come in."
- Holds when Lion is run: `aggregated-relation-plain-rule` is `candidate`. "A relation whose rules aggregate merges what each key gets with those aggregates, as one that declares a merge does: the other columns of the head are the key, and every fact of the relation and every rule with a plain head for it gives a candidate, whatever order they come in."
- Holds when Lion is run: rule `a-key-holds-the-join-of-its-candidates` holds. "A relation whose rules aggregate merges what each key gets with those aggregates, as one that declares a merge does: the other columns of the head are the key, and every fact of the relation and every rule with a plain head for it gives a candidate, whatever order they come in."
- Stated, not checked by running Lion: decided `merging-what-a-key-gets`: `any-aggregate-merge`. "A merge takes any aggregate, `aggregate/sum` and `aggregate/count` among them; only a lattice aggregate can go through recursion."
- Holds when Lion is run: `merge-with-sum` is `sum`. "A merge takes any aggregate, `aggregate/sum` and `aggregate/count` among them; only a lattice aggregate can go through recursion."
- Stated, not checked by running Lion: decided `rule-retraction`: `retract-the-form`. "A `rule` or `invariant` form inside `retract`, written as it was added, takes that rule or invariant back, and the relations whose rules changed are derived again."
- Holds when Lion is run: `rule-removal` is `possible`. "A `rule` or `invariant` form inside `retract`, written as it was added, takes that rule or invariant back, and the relations whose rules changed are derived again."
- Holds when Lion is run: `invariant-removal` is `possible`. "A `rule` or `invariant` form inside `retract`, written as it was added, takes that rule or invariant back, and the relations whose rules changed are derived again."

<a id="skill-eval-agent-folder"></a>

## skill-eval-agent-folder

Now: `outside-repository`.

- 2026-11-18 `skill-eval-agent-folder`: `outside-repository` over `inside-repository`: "Each agent works in a folder of its own outside the repository, inside a folder that cannot be listed, and its prompts and transcripts are written straight to `out/skill-eval/<run>/`, which it never sees." (`skill-eval-outside-repository.json`)

<a id="skill-eval-outside-repository"></a>

### A skill eval's agent works outside the repository, and never sees a transcript

Recorded 2026-11-18 in `history/notes/skill-eval-outside-repository.json`.

**Context.** `bun run skill-eval` ran each agent in a folder under `out/skill-eval/`, inside the repository. A headless agent there loads the repository's `CLAUDE.md` and the index of the memory Claude Code keeps for the repository, so every run of the research skill's eval worked with Lion's developer instructions and the maintainer's notes about the skill in context. A trial of the reasoning skill found a second leak: it kept each run's transcripts in the folder the agent worked in, and a later session read the earlier one's transcript instead of the record the trial meant to test.

**Decision.** Each agent works in a folder of its own outside the repository, inside a folder that cannot be listed, and its prompts and transcripts are written straight to `out/skill-eval/<run>/`, which it never sees. When its sessions end, its folder is copied there and graded.

**Consequences.** No run reads the repository's instructions, the maintainer's memory, another run's work, or a transcript. Scores of the research skill's eval recorded before this change were taken with the repository's instructions and memory in context, so they are not comparable with later ones. A run's folder is in the system's temporary folder while its sessions run, so a reboot during a run loses that run.

**Alternatives considered.**

- Keep the agents under `out/skill-eval/` and turn the instructions off with settings. Claude Code loads `CLAUDE.md` from the folder it runs in and every folder above it, and keys its memory by the repository. No setting the runner passes stops both, and a new version could start loading something else.
- Keep each run's transcripts beside its agent's folder. An agent lists the folder above its own. One did, and read the earlier session's transcript.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `skill-eval-agent-folder`: `outside-repository`. "Each agent works in a folder of its own outside the repository, inside a folder that cannot be listed, and its prompts and transcripts are written straight to `out/skill-eval/<run>/`, which it never sees."
- Holds when Lion is run: rule `skill-eval-isolated-runs` holds. "Each agent works in a folder of its own outside the repository, inside a folder that cannot be listed, and its prompts and transcripts are written straight to `out/skill-eval/<run>/`, which it never sees."
- Holds when Lion is run: `skill-eval-agent-folder` is `outside-repository`. "Each agent works in a folder of its own outside the repository, inside a folder that cannot be listed, and its prompts and transcripts are written straight to `out/skill-eval/<run>/`, which it never sees."

<a id="asking-what-would-hold"></a>

## asking-what-would-hold

Now: `assuming-question`.

- 2026-11-18 `asking-what-would-hold`: `assuming-question` over `binding-assumption`, `additions-only`, `copy-outside`: "`["assuming", change, ..., expression]` gives what the expression gives in the database as it would be after the changes, each a `fact` or `retract` form made in order as that form makes it, with keys, merges, and invariants, and leaves the database as it is." (`asking-what-would-hold.json`)

<a id="asking-what-would-hold"></a>

### `assuming` asks a question of the database as it would be after some changes

Recorded 2026-11-18 in `history/notes/asking-what-would-hold.json`.

**Context.** A program that wanted to know what would follow from a change had to make the change and undo it, or copy the database, as the lion-research skill's "What if" pattern did with a copy of the model on disk. A rule could not ask it at all. The research run on separation logic (`research/runs/separation-logic/`) found this in the magic wand, P −∗ Q: what holds once the state is extended with a part where P holds. Over facts, which can be used again, that is hypothetical reasoning: Bonner's embedded implications in Datalog, and the implication goals of λProlog and Lolli. Bonner showed that hypothetical additions raise the data complexity of Datalog from PTIME to PSPACE, and keep the fixpoint independent of how it is stratified.

**Decision.** `["assuming", change, ..., expression]` gives what the expression gives in the database as it would be after the changes, each a `fact` or `retract` form made in order as that form makes it, with keys, merges, and invariants, and leaves the database as it is. It is a question, as `find` is: in plain code it is asked right away, and in a rule, query, or `find` it is asked for each answer, with the values the answer bound in place. What a change states must be known then, and every other variable of the expression is its own.

**Consequences.** The engine asks an `assuming` by making a database of its own that shares the declarations, rules, invariants, and every fact it does not change, making the changes there, and asking the expression of it. The question rules carry over unchanged: a rule cannot ask, through `assuming`, about a relation that depends on its own head, and `why` shows an `assuming` that held as a check. The interop grid has two new rows, and both give in every place what plain code gives. Each `assuming` in a rule costs a derivation per answer, which the docs say.

**Alternatives considered.**

- Let `assuming` bind the variables of its goal, as a relation call does. Every other question, `not`, `exists`, and a goal used as a value, binds nothing outside it, and `find` gives what it matches; an `assuming` around a `find` gives the values without a second rule for questions.
- Additions only, as in Bonner's hypothetical Datalog. `retract` is the other half of what a change is in Lion, and Sáenz-Pérez added hypothetical deletion for the same reason; a question that could add but not take away would be a special case of the change forms.
- Keep making a copy of the database outside the program. A rule cannot ask a copy, and a copy made by hand is a second database whose answers the program cannot check.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `asking-what-would-hold`: `assuming-question`. "`["assuming", change, ..., expression]` gives what the expression gives in the database as it would be after the changes, each a `fact` or `retract` form made in order as that form makes it, with keys, merges, and invariants, and leaves the database as it is."
- Holds when Lion is run: `assuming` exists. "`["assuming", change, ..., expression]` gives what the expression gives in the database as it would be after the changes, each a `fact` or `retract` form made in order as that form makes it, with keys, merges, and invariants, and leaves the database as it is."
- Holds when Lion is run: rule `assuming-is-a-question` holds. "It is a question, as `find` is: in plain code it is asked right away, and in a rule, query, or `find` it is asked for each answer, with the values the answer bound in place."
- Holds when Lion is run: `assuming-leaves-database` is `unchanged`. "`["assuming", change, ..., expression]` gives what the expression gives in the database as it would be after the changes, each a `fact` or `retract` form made in order as that form makes it, with keys, merges, and invariants, and leaves the database as it is."
- Holds when Lion is run: `assuming-in-rule` is `asked-per-answer`. "It is a question, as `find` is: in plain code it is asked right away, and in a rule, query, or `find` it is asked for each answer, with the values the answer bound in place."

<a id="schema-asks-about-another-value"></a>

## schema-asks-about-another-value

Now: `only-smaller-values`.

- 2026-11-18 `schema-asks-about-another-value`: `only-smaller-values` over `any-value-but-an-equal-one`: "Asked about again for a smaller value, one that holds fewer values, counting each character of a string, it is checked as any schema is. Asked about again for any other value, the check is refused." (`schema-asks-about-itself.json`)

<a id="schema-asks-about-itself"></a>

### A schema that asks about itself gets its least consistent answer, and asks again only about smaller values

Recorded 2026-11-18 in `history/notes/schema-asks-about-itself.json`.

**Context.** A schema already did not fit when its shape came back to it without going into the value, so ['schema', 'Loop', ['schema/anyOf', 'Loop', 1]] fits only 1. But a lambda in a shape that asked about its own schema started a new check, which did not know of the one under way. So ['schema', 'Same', ['lambda', ['v'], ['schema/fits?', 'v', 'Same']]] asked the same question forever, and Lion ran out of memory instead of answering, as did a schema that asked about a larger value each time. The research run on CIRT, the calculus of inductive refinement types (arXiv 2611.20867), found this. It also found that a type defined through its own negation has no consistent meaning (Liquid Haskell rejects such types), while one that refers to itself only at a strictly smaller index is well-founded (CIRT, Liquid Haskell's stratified types, Tores).

**Decision.** A named schema being checked is known to every check its shape starts, through a predicate too. Asked about again for the same value, it answers what the check under way assumes, which is first that the value does not fit. If the shape then says the value fits, it is checked again assuming that it fits, and if that disagrees too, whether the value fits has no answer, and the check fails. Asked about again for a smaller value, one that holds fewer values, counting each character of a string, it is checked as any schema is. Asked about again for any other value, the check is refused. A schema whose shape cannot ask about a schema, since it holds no lambda, relation, or other function that runs Lion code, is checked as before, at no cost.

**Consequences.** Every check of a schema whose lambdas ask about schemas ends: with an answer, with no answer, or refused, and never by running out of memory. The least answer that agrees with itself is the least fixed point the docs promised, 'finitely many steps', so a schema that only asks the same question again does not fit, and a loop through its shape gives the same answer as before. A lambda may recurse through not on a smaller part of the value, as stratified types do. A lambda that recursed on a number, such as asking about the next one, or on a value of the same size, is refused, even when it would have ended: a plain function can do that work. A failure inside another schema's lambda makes that schema not fit, as any failing lambda does.

**Alternatives considered.**

- Fail with an error whenever a lambda asks about its own schema for the same value. A schema that only asks the same question again has a consistent answer, that the value does not fit, and the docs promise it.
- Answer that the value does not fit, as a loop through a shape does. A schema that fits exactly the values that do not fit it would then fit, which contradicts its own definition.
- A third answer, 'unknown', for a schema with no consistent answer, as three-valued semantics of logic programs give. not, cond, find, and every schema function work with true and false, and a third value would change all of them.
- Refuse only a value equal to the one being checked. A lambda that asks about a larger value each time would still run out of memory.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `schema-asks-about-itself`: `least-consistent-answer-else-no-answer`. "Asked about again for the same value, it answers what the check under way assumes, which is first that the value does not fit."
- Stated, not checked by running Lion: decided `schema-asks-about-another-value`: `only-smaller-values`. "Asked about again for a smaller value, one that holds fewer values, counting each character of a string, it is checked as any schema is. Asked about again for any other value, the check is refused."
- Holds when Lion is run: rule `schema-asks-about-itself` holds. "A named schema being checked is known to every check its shape starts, through a predicate too."

<a id="schema-asks-about-itself"></a>

## schema-asks-about-itself

Now: `least-consistent-answer-else-no-answer`.

- 2026-11-18 `schema-asks-about-itself`: `least-consistent-answer-else-no-answer` over `always-error`, `does-not-fit`, `third-truth-value`: "Asked about again for the same value, it answers what the check under way assumes, which is first that the value does not fit." (`schema-asks-about-itself.json`)

<a id="assuming-and-invariants"></a>

## assuming-and-invariants

Now: `invariants-keep-the-database`.

- 2026-11-18 `assuming-and-invariants`: `invariants-keep-the-database` over `checked-like-fact`, `skipped-inside-invariants`: "`assuming` makes its changes with keys and merges, and no invariant refuses them: an invariant keeps the database, and a change that is only assumed does not change the database." (`assuming-and-invariants.json`)

<a id="assuming-and-invariants"></a>

### An invariant does not refuse a change that `assuming` only assumes

Recorded 2026-11-18 in `history/notes/assuming-and-invariants.json`.

**Context.** Core 0.14.0 made each change of an `assuming` as its `fact` or `retract` form would make it, with keys, merges, and invariants. CI then found an invariant whose filter asks with `assuming` that held of different facts in different orders: declared after the facts n(-4) and n(-2) it held, and with the invariant declared first, adding n(-2) was refused. An invariant applied to the worlds its own filter assumes only once it had been declared, and in the world n(-2)'s filter assumed, the invariant failed for n(-4). An invariant whose `assuming` adds a new fact for each answer, such as n(x + 1), never finished: each assumed world checked the invariant again, which assumed again.

**Decision.** `assuming` makes its changes with keys and merges, and no invariant refuses them: an invariant keeps the database, and a change that is only assumed does not change the database. This holds of every invariant: one written with `invariant`, the one a relation's `schema` option stands for, and the one an equality rule holds as.

**Consequences.** With `["invariant", ["shift", "?p", "sun"], {"assert": "none"}]`, adding `["fact", ["shift", "cy", "sun"]]` fails, while `["assuming", ["fact", ["shift", "cy", "sun"]], ["find", "?p", ["shift", "?p", "sun"]]]` is `["cy"]`. An invariant can ask with `assuming` what a change would do, holds of the same facts whatever order they and the invariant came in, and never asks itself again. An `assuming` can ask about a world the database would refuse, such as one where a row does not fit its relation's schema; its expression is answered there as the facts and rules give it. A change that fails for another reason, such as a relation call with the wrong number of arguments, still fails the question in the same words. The part of the decision `asking-what-would-hold` that made changes with invariants is decided again here.

**Alternatives considered.**

- Keep checking invariants in an assumed world, declare an invariant before checking it, and stop the recursion. An invariant that asks with `assuming` would then hold only if it held in every world its own filter assumes, and in every world those assume. Ending that regress needs a rule of its own, as the least consistent answer is for schemas, for a question no program has needed.
- Check invariants in an assumed world, except while an invariant is being checked. The same `assuming` would answer differently in plain code and in an invariant's goal, where an expression gives what it gives in plain code.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `assuming-and-invariants`: `invariants-keep-the-database`. "`assuming` makes its changes with keys and merges, and no invariant refuses them: an invariant keeps the database, and a change that is only assumed does not change the database."
- Holds when Lion is run: `assuming-change-an-invariant-refuses` is `assumed`. "With `["invariant", ["shift", "?p", "sun"], {"assert": "none"}]`, adding `["fact", ["shift", "cy", "sun"]]` fails, while `["assuming", ["fact", ["shift", "cy", "sun"]], ["find", "?p", ["shift", "?p", "sun"]]]` is `["cy"]`."
- Holds when Lion is run: `invariant-asking-assuming-order` is `independent`. "An invariant can ask with `assuming` what a change would do, holds of the same facts whatever order they and the invariant came in, and never asks itself again."
- Holds when Lion is run: `invariant-assuming-a-new-fact-each-answer` is `ends`. "An invariant can ask with `assuming` what a change would do, holds of the same facts whatever order they and the invariant came in, and never asks itself again."

<a id="following-a-change-to-facts"></a>

## following-a-change-to-facts

Now: `candidates-by-level`.

- 2026-11-19 `following-a-change-to-facts`: `candidates-by-level` over `take-out-and-derive-again`, `weights-alone`, `rounds-in-a-trace`: "Every derived row has a weight: the number of its candidates, each a fact or an answer of a rule's body that gives the row, and the row holds while its weight is above zero." (`rows-carry-weights.json`)

<a id="order-a-rule-head-sum-adds-in"></a>

## order-a-rule-head-sum-adds-in

Now: `sort-order`.

- 2026-11-19 `order-a-rule-head-sum-adds-in`: `sort-order` over `order-found`: "A sum or a mean of numbers that are not all whole is added up in sort order." (`rows-carry-weights.json`)

<a id="two-rows-with-one-key-inside-a-group"></a>

## two-rows-with-one-key-inside-a-group

Now: `read-from-the-level-after`.

- 2026-11-19 `two-rows-with-one-key-inside-a-group`: `read-from-the-level-after` over `both-for-a-level`, `pair-from-the-same-level`: "A row that comes while another row with its key is held is read from the level after: by then the pair that makes the two one holds, and the row that holds the value its class no longer writes has ended, so no answer finds two rows with one key." (`rows-read-when-held.json`)

<a id="rows-read-when-held"></a>

### A row beside one with its key is read a level later, `why` finds its answer when asked, and a group keeps only what its rules need

Recorded 2026-11-19 in `history/notes/rows-read-when-held.json`.

**Context.** rows-carry-weights left four gaps. Inside the group that derives a keyed relation, a row a rule derived beside a row with its key joined at its level, and the pair that made the two one held from the next, so for one level a rule of that group could find both rows: an answer the engine before it did not give. `why` after a change derived the group again, though each row's level was kept. One break, taking out the rule that an answer's rows must all have been held at one level, changed a followed database and a fresh one the same way, so no property caught it, and neither did one that made `why` tell an invented row by the first answer found. And a database kept much more: after the twins workload 704 megabytes where main kept 133, and after every path among 100,000 nodes 360 where it kept 233.

**Decision.** A row that comes while another row with its key is held is read from the level after: by then the pair that makes the two one holds, and the row that holds the value its class no longer writes has ended, so no answer finds two rows with one key. A row that is never held is read from the level it is held from. `why` finds how a row came about when it is asked: of the answers that give the row at the level it is held from, the least of the first rule that has one, worked out from the rows there are. Where a key or an equality rule made values one, the group's answers are worked out again once after a change, to tell its rows through the values made one. A group whose rules read nothing of its own keeps a weight for each row in its table and nothing else, and any other group keeps a row's candidates and time on the row itself.

**Consequences.** No rule finds two rows with one key, not even a rule of the group that derives them, and a change keeps no explanations and works none out. After the twins workload a database keeps 400 megabytes where it kept 704 and main keeps 133; after every path among 100,000 nodes it keeps 238 where it kept 360 and main keeps 233; after asking a rule that invents it keeps 186 where it kept 444 and main keeps 121. Shortest distances by an aggregate that recurses still keep 143 megabytes where main keeps 32. Deriving 2,500 pairs of twins whose mothers a key makes one runs at 1.25 times the speed of main where it ran at 0.72, every path on a chain of 150 at 0.78 to 0.88 where it ran at 0.8, and lattice recursion still at about 0.6. The engine is 355 lines larger than after rows-carry-weights: 14,438 lines of code where main has 13,251, with 1,650 functions. Five properties now check what no comparison of two databases could, each shown to fail on the break it is for, and `bun run mutate` stops a mutation's tests after ten minutes and counts the break caught.

**Alternatives considered.**

- Hold the pair that makes two rows one from the level the second row comes in. A row and the row it became then held each other up, so taking away the fact behind the merge left it in place.
- Let a rule of the group see both rows for one level. It gives an answer that a database deriving the rows from nothing in the engine before rows-carry-weights never gave, to any rule that combines two rows of one key.
- Keep each row's derivation as the row is derived. It costs memory for every row and work for every change, for an answer the levels the rows keep already give.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `two-rows-with-one-key-inside-a-group`: `read-from-the-level-after`. "A row that comes while another row with its key is held is read from the level after: by then the pair that makes the two one holds, and the row that holds the value its class no longer writes has ended, so no answer finds two rows with one key."
- Holds when Lion is run: `rule-reading-two-rows-with-one-key-in-its-group` is `never-both`. "A row that comes while another row with its key is held is read from the level after: by then the pair that makes the two one holds, and the row that holds the value its class no longer writes has ended, so no answer finds two rows with one key."
- Stated, not checked by running Lion: decided `where-why-finds-a-derivation`: `found-when-asked`. "`why` finds how a row came about when it is asked: of the answers that give the row at the level it is held from, the least of the first rule that has one, worked out from the rows there are."
- Holds when Lion is run: `why-of-a-row-several-answers-give` is `least-at-its-level`. "`why` finds how a row came about when it is asked: of the answers that give the row at the level it is held from, the least of the first rule that has one, worked out from the rows there are."
- Stated, not checked by running Lion: decided `what-a-group-keeps-of-its-rows`: `what-its-rules-need`. "A group whose rules read nothing of its own keeps a weight for each row in its table and nothing else, and any other group keeps a row's candidates and time on the row itself."
- Stated, not checked by running Lion: `twins-kept-mb` is 400. "After the twins workload a database keeps 400 megabytes where it kept 704 and main keeps 133"
- Stated, not checked by running Lion: `hundred-thousand-paths-kept-mb` is 238. "after every path among 100,000 nodes it keeps 238 where it kept 360 and main keeps 233"
- Stated, not checked by running Lion: `rule-that-invents-kept-mb` is 186. "after asking a rule that invents it keeps 186 where it kept 444 and main keeps 121"
- Stated, not checked by running Lion: `twins-from-nothing-speed-vs-main` is 1.25. "Deriving 2,500 pairs of twins whose mothers a key makes one runs at 1.25 times the speed of main where it ran at 0.72"

<a id="what-a-group-keeps-of-its-rows"></a>

## what-a-group-keeps-of-its-rows

Now: `what-its-rules-need`.

- 2026-11-19 `what-a-group-keeps-of-its-rows`: `what-its-rules-need` over `an-entry-for-every-row`: "A group whose rules read nothing of its own keeps a weight for each row in its table and nothing else, and any other group keeps a row's candidates and time on the row itself." (`rows-read-when-held.json`)

<a id="where-why-finds-a-derivation"></a>

## where-why-finds-a-derivation

Now: `found-when-asked`.

- 2026-11-19 `where-why-finds-a-derivation`: `found-when-asked` over `kept-with-each-row`, `derived-again-after-a-change`: "`why` finds how a row came about when it is asked: of the answers that give the row at the level it is held from, the least of the first rule that has one, worked out from the rows there are." (`rows-read-when-held.json`)

<a id="completion-proof-scope"></a>

## completion-proof-scope

Now: `visible-changes`.

- 2026-11-19 `completion-proof-scope`: `visible-changes` over `every-change`: "A screen recording is the proof of a change people see, such as the graph editor or the website; a change to the language, the CLI, the tools, or the docs' text is proved by its properties, `bun run compare`, and its measurements." (`process-costs-what-it-earns.json`)

<a id="process-costs-what-it-earns"></a>

### The record's pages hold no trace of the commit they are in, a reworded sentence of the docs leaves the record instead of failing it, and only a change people see is proved by a recording

Recorded 2026-11-19 in `history/notes/process-costs-what-it-earns.json`.

**Context.** Of the 81 commits from November 16 to 19, 37 were `docs: write the project record's pages for <hash>`. The timeline counted every commit and listed a source by its date, so a commit could not hold its own pages: after it, `bun run history check` failed until a second commit wrote them again and an amend settled that one. `history/notes/16-docs-head.json` pins 654 sentences of the docs, so rewording one failed the check until its claim quoted the new words. AGENTS.md asked for a screen recording after every change, also when the change was to the language and its proof was its properties and what `bun run compare` printed. And the README's guarantees described the engine's weights, levels, and stages, so every rewrite of the engine was a rewrite of the reader's reference too.

**Decision.** The timeline no longer counts commits, and lists the sources of an item in the order its commits and notes were made, then the documents, then what Lion does today, so the pages a working tree gives are the pages its commit holds. A claim that quotes a document in words the document no longer holds is left out of the model, and `bun run history check` lists it as a note instead of failing. A screen recording is the proof of a change people see, such as the graph editor or the website; a change to the language, the CLI, the tools, or the docs' text is proved by its properties, `bun run compare`, and its measurements. How the engine follows a change moved from the README to `packages/core/src/logic/ENGINE.md`.

**Consequences.** A change is one commit again: `bun run history write` before it gives the pages it holds, and the property that the pages of a commit are the pages its working tree gave checks that on generated histories, and fails on the timeline as it was. A reworded sentence's claim waits, listed, until someone reads the new words, so the record checks fewer of the docs' sentences as they change; the docs' programs are still run by `bun run compare main --docs`. The README's guarantees now say what a program can observe.

**Alternatives considered.**

- Build the pages in CI and stop committing them. The website is served from `docs/` on `main`, and readers look for `CHANGELOG.md` and `DECISIONS.md` in the repository, so the pages are committed; once they no longer depend on their commit, committing them costs nothing.
- Keep failing the check on a reworded sentence. It made every improvement to the docs a change to the record as well, for sentences whose programs are already checked by running them.
- Keep a recording for every change. A recording of a terminal printing test results shows less than the results themselves.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `record-pages-and-their-commit`: `pages-from-the-record-alone`. "The timeline no longer counts commits, and lists the sources of an item in the order its commits and notes were made, then the documents, then what Lion does today, so the pages a working tree gives are the pages its commit holds."
- Holds when Lion is run: `changelog-commit-count` is removed. "The timeline no longer counts commits, and lists the sources of an item in the order its commits and notes were made, then the documents, then what Lion does today, so the pages a working tree gives are the pages its commit holds."
- Stated, not checked by running Lion: rule `pages-from-the-record-alone` holds. "The timeline no longer counts commits, and lists the sources of an item in the order its commits and notes were made, then the documents, then what Lion does today, so the pages a working tree gives are the pages its commit holds."
- Stated, not checked by running Lion: decided `reworded-doc-sentence`: `claim-left-out`. "A claim that quotes a document in words the document no longer holds is left out of the model, and `bun run history check` lists it as a note instead of failing."
- Stated, not checked by running Lion: `history-check-on-reworded-doc-sentence` is `note`. "A claim that quotes a document in words the document no longer holds is left out of the model, and `bun run history check` lists it as a note instead of failing."
- Stated, not checked by running Lion: decided `completion-proof-scope`: `visible-changes`. "A screen recording is the proof of a change people see, such as the graph editor or the website; a change to the language, the CLI, the tools, or the docs' text is proved by its properties, `bun run compare`, and its measurements."
- Stated, not checked by running Lion: rule `completion-proof-recording` holds. "A screen recording is the proof of a change people see, such as the graph editor or the website; a change to the language, the CLI, the tools, or the docs' text is proved by its properties, `bun run compare`, and its measurements."
- Stated, not checked by running Lion: decided `engine-mechanics-docs`: `engine-md`. "How the engine follows a change moved from the README to `packages/core/src/logic/ENGINE.md`."
- Holds when Lion is run: `engine-md` exists. "How the engine follows a change moved from the README to `packages/core/src/logic/ENGINE.md`."

<a id="engine-mechanics-docs"></a>

## engine-mechanics-docs

Now: `engine-md`.

- 2026-11-19 `engine-mechanics-docs`: `engine-md` over `readme-guarantees`: "How the engine follows a change moved from the README to `packages/core/src/logic/ENGINE.md`." (`process-costs-what-it-earns.json`)

<a id="record-pages-and-their-commit"></a>

## record-pages-and-their-commit

Now: `pages-from-the-record-alone`.

- 2026-11-19 `record-pages-and-their-commit`: `pages-from-the-record-alone` over `second-pages-commit`, `pages-built-in-ci`: "The timeline no longer counts commits, and lists the sources of an item in the order its commits and notes were made, then the documents, then what Lion does today, so the pages a working tree gives are the pages its commit holds." (`process-costs-what-it-earns.json`)

<a id="reworded-doc-sentence"></a>

## reworded-doc-sentence

Now: `claim-left-out`.

- 2026-11-19 `reworded-doc-sentence`: `claim-left-out` over `check-fails`: "A claim that quotes a document in words the document no longer holds is left out of the model, and `bun run history check` lists it as a note instead of failing." (`process-costs-what-it-earns.json`)

<a id="condition-truth"></a>

## condition-truth

Now: `true-or-false`.

- 2026-11-19 `condition-truth`: `true-or-false` over `scheme-truth`: "A condition is a boolean in `and`, `or`, `not`, and `boolean/not` as it is in `cond` and in a rule's filter" (`names-by-scope.json`, `r7rs-departures-decided.json`)

<a id="r7rs-departures-decided"></a>

### Ten of the differences from Scheme that R7RS-small's cases show are departures, each for a reason Lion already has

Recorded 2026-11-21 in `history/notes/r7rs-departures-decided.json`.

**Context.** The probes `r7rs-<section>-<what>` run 36 cases that R7RS-small settles, and in 20 of them Lion gave something else than Scheme. The rule `scheme-racket-semantics` names a departure as an exception in a decision, so each difference was a finding in `known.json` until it was decided. On 2026-11-21 the user chose, for each, the recommendation it was listed with: ten are fixed, so that Lion gives what Scheme gives, in the changes that follow this one, and the ten this record names are departures.

**Decision.** Ten cases stay as they are, as departures from Scheme. A condition is a boolean in `and`, `or`, `not`, and `boolean/not` as it is in `cond` and in a rule's filter, so `(and 1 2)`, `(or #f 3)`, and `(not 3)` fail where Scheme gives 2, 3, and #f. A `cond` case is a condition and one result, written with `begin` when it is a sequence, so every case stays a pair. Forcing a promise while it is being forced fails, as Racket's `force` does, where R7RS gives the first value computed. `func/catch` gives its handler a record of the failure, with what was raised under `value`, so one handler reads every failure the same way, where Scheme's `guard` gives the raised object. A record is a JSON value that never changes: `object/set` gives a new one, as Racket's immutable `hash-set` does, where an R7RS record's modifier changes it. A string's positions and length count UTF-16 code units, as JavaScript's do, for every string function alike, until a decision moves them all to characters together. `array/map` takes one list and the function, data first, and a function that pairs up lists, `array/zip`, serves where Scheme's `map` takes several. A continuation resumes once, since the delimited part runs in a fiber of its own, where Scheme's can resume again.

**Consequences.** The ten cases leave `known.json`: the rule `scheme-racket-semantics` excepts them, and what this record asserts of each is what its probe gives. The other ten wait in `known.json` until the change that fixes each. Lion's list of departures from Scheme grows from one to eleven.

**Alternatives considered.**

- Give what Scheme gives in all twenty cases. Six of the ten would undo a rule Lion keeps on purpose: that conditions are booleans, that values are immutable data facts can hold, that a catch handler reads every failure the same way, and that a continuation's fiber goes on once.
- Except all twenty. In the other ten Lion fails or gives a value Scheme does not for no reason of its own, as `(+)` failing while the README says `number/add` works as `+` does.
- Count string positions in characters now. Every string function counts code units, so changing `string/length` alone would make its positions disagree with `string/slice`, `string/indexOf`, and `string/split`; that is a decision for all of them at once.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `condition-truth`: `true-or-false`. "A condition is a boolean in `and`, `or`, `not`, and `boolean/not` as it is in `cond` and in a rule's filter"
- Holds when Lion is run: `r7rs-4.2.1-and-gives-last-value` is `error`. "so `(and 1 2)`, `(or #f 3)`, and `(not 3)` fail where Scheme gives 2, 3, and #f"
- Holds when Lion is run: `r7rs-4.2.1-or-gives-first-true-value` is `error`. "so `(and 1 2)`, `(or #f 3)`, and `(not 3)` fail where Scheme gives 2, 3, and #f"
- Holds when Lion is run: `r7rs-6.3-not-of-non-boolean` is `error`. "so `(and 1 2)`, `(or #f 3)`, and `(not 3)` fail where Scheme gives 2, 3, and #f"
- Holds when Lion is run: `r7rs-4.2.1-cond-clause-sequence` is `error`. "A `cond` case is a condition and one result"
- Holds when Lion is run: `r7rs-4.2.5-force-reentrant` is `error`. "Forcing a promise while it is being forced fails"
- Holds when Lion is run: `r7rs-4.2.7-raise-handler-gets-raised-object` is `record`. "`func/catch` gives its handler a record of the failure"
- Holds when Lion is run: `r7rs-5.5-record-modifier-mutates` is `unchanged`. "`object/set` gives a new one"
- Holds when Lion is run: `r7rs-6.7-string-length-counts-characters` is `two`. "A string's positions and length count UTF-16 code units"
- Holds when Lion is run: `r7rs-6.10-map-several-lists` is `error`. "`array/map` takes one list and the function"
- Holds when Lion is run: `r7rs-6.10-continuation-resumed-twice` is `error`. "A continuation resumes once"
- Stated, not checked by running Lion: decided `cond-case-shape`: `one-result`. "A `cond` case is a condition and one result, written with `begin` when it is a sequence, so every case stays a pair."
- Stated, not checked by running Lion: decided `reentrant-force`: `fails`. "Forcing a promise while it is being forced fails, as Racket's `force` does, where R7RS gives the first value computed."
- Stated, not checked by running Lion: decided `catch-handler-argument`: `failure-record`. "`func/catch` gives its handler a record of the failure, with what was raised under `value`, so one handler reads every failure the same way"
- Stated, not checked by running Lion: decided `record-mutability`: `immutable`. "A record is a JSON value that never changes: `object/set` gives a new one, as Racket's immutable `hash-set` does"
- Stated, not checked by running Lion: decided `string-positions`: `utf16-code-units`. "A string's positions and length count UTF-16 code units, as JavaScript's do, for every string function alike, until a decision moves them all to characters together."
- Stated, not checked by running Lion: decided `map-arguments`: `one-list`. "`array/map` takes one list and the function, data first, and a function that pairs up lists, `array/zip`, serves where Scheme's `map` takes several."
- Stated, not checked by running Lion: decided `continuation-shots`: `one-shot`. "A continuation resumes once, since the delimited part runs in a fiber of its own, where Scheme's can resume again."
- Holds when Lion is run: rule `scheme-racket-semantics` holds. "Ten cases stay as they are, as departures from Scheme."

<a id="define-scope"></a>

## define-scope

Now: `body`.

- 2026-11-19 `define-scope`: `body` over `global`: "A `define` binds in the body it stands in, a lambda's or the program's, and a name read before its `define` has run fails with `UndefinedYetError`." (`names-by-scope.json`)

<a id="form-name-bindings"></a>

## form-name-bindings

Now: `shadow-in-scope`.

- 2026-11-19 `form-name-bindings`: `shadow-in-scope` over `refused`: "A parameter or a `define` can take a special form's name, and an array that starts with it is a call where the binding is in scope; a relation or schema still cannot, since its name is bound in every run of its database." (`names-by-scope.json`)

<a id="aggregated-relation-candidates"></a>

## aggregated-relation-candidates

Now: `merge-from-rules`.

- 2026-11-19 `aggregated-relation-candidates`: `merge-from-rules` over `facts-refused`: "A relation whose rules aggregate merges what each key gets with those aggregates, as one that declares a merge does: the other columns of the head are the key, and every fact of the relation and every rule with a plain head for it gives a candidate, whatever order they come in." (`one-relation-model.json`)

<a id="rule-retraction"></a>

## rule-retraction

Now: `retract-the-form`.

- 2026-11-19 `rule-retraction`: `retract-the-form` over `impossible`, `by-name`: "A `rule` or `invariant` form inside `retract`, written as it was added, takes that rule or invariant back, and the relations whose rules changed are derived again." (`one-relation-model.json`)

<a id="assuming-changes"></a>

## assuming-changes

Now: `fact-retract-rule`.

- 2026-11-19 `assuming-changes`: `fact-retract-rule` over `fact-retract-only`, `invariant-changes`: "A change of `assuming` is a `fact`, `retract`, or `rule` form, made as that form makes it on its own: `["assuming", ["rule", head, ...body], expression]` adds the rule, and a `retract` takes back the rules and invariants it names as well as facts, so `["assuming", ["retract", ["rule", head, ...body]], expression]` asks what would hold without the rule." (`assuming-rules.json`)

<a id="assuming-rules"></a>

### `assuming` adds rules and takes rules and invariants back, as the forms it holds do on their own

Recorded 2026-11-19 in `history/notes/assuming-rules.json`.

**Context.** Once `retract` took `rule` and `invariant` forms back, `assuming` still took only `fact` and `retract` forms of relation calls. `["assuming", ["retract", ["rule", head, ...body]], expression]` made the rule form as a real `rule` form, which added the rule to the database, and then refused it: `assuming takes relation calls in its retract forms`. So a program could not ask what would hold without a rule, or with one more, and asking it changed the database. Two older surprises came up on the way. A `retract` that named facts and a rule took the facts away when taking the rule back broke an invariant, though its message said nothing changed. And a rule that asks `assuming` kept a row after a change to the facts its question reads: with `["rule", ["bridges", "?x", "?y"], ["pair", "?x", "?y"], ["assuming", ["fact", ["e", "?x", "?y"]], ["node", "?y"]]]`, retracting `["node", "a"]` left `["bridges", "a", "a"]`, since following a change asks each question as it was before the change, and `assuming` asks the database as it is.

**Decision.** A change of `assuming` is a `fact`, `retract`, or `rule` form, made as that form makes it on its own: `["assuming", ["rule", head, ...body], expression]` adds the rule, and a `retract` takes back the rules and invariants it names as well as facts, so `["assuming", ["retract", ["rule", head, ...body]], expression]` asks what would hold without the rule. A rule or invariant form there is held, never made: its parts are evaluated as the form would evaluate them, and the database does not change, also when the question is refused. No invariant refuses an assumed change, not even the one an assumed rule that says two values are the same holds as, which the same rule in the database does not hold either for an assumed fact. In a rule, the variables of a held rule that the rule around it binds take the answer's values, and every other one is the held rule's own, as for every question. A `retract` of facts and rules is one change, and a rule that asks `assuming` is derived again and compared after a change, as one that holds a function from the host is.

**Consequences.** The database makes every change with one function, which writes facts, gives the database rules and invariants, or both, and undoes all of it when an invariant breaks; `retract` is one function for facts, rules, and invariants, and an assumption makes its changes with the same functions the forms use, on a database of its own whose rules are its own. Properties in `logic/tests/assuming.test.ts` check an assumed retraction against a database that never had the rules, an assumed rule against one that has it, a rule that assumes against plain code with the answer's values in place, a snapshot, and a database that derives anew after changes to the facts, which is what found the stale row; another checks that an assumption never changes the database, and another that an assumed rule that says two values are the same gives what the same rule in the database gives an assumed fact. In `logic/tests/invariants.test.ts`, a retract of facts, rules, and invariants is checked against the change made without invariants, and an invariant that holds a function from the host that reads `q` on its own is checked against a plain model of what the function reads; that property catches the mutation `bun run mutate` had reported MISSED. The interop grid has two new rows, an assumed rule over `?x` and a rule taken back, each like plain code in all 17 places. Measured against the change before it: 15,207 code lines where it had 15,093, 1,727 functions where it had 1,713, and no new special form, library function, kind of error, or message; the grid has 979 cells like plain code where it had 947, and the same 3 exceptions. Over two runs of `bun run bench` every benchmark read 0.87 to 1.24 of the earlier time, and the two that read slowest, every path on a 150 chain and 300 rules added one form at a time, read 0.97 to 1.06 and 0.91 to 1.06 when run alone three times. Every workload of `bun run scale` grows at most as the facts do; retracting facts 100 per form, which a first version of `retract` slowed to 0.87 by working out rules it was not given, reads 0.96 to 0.99 at 100,000 facts. An `assuming` cannot hold `exists` in its changes, which a `fact` or `retract` form can on its own.

**Alternatives considered.**

- Let `assuming` take `invariant` forms too. No invariant refuses a change that is only assumed, so an assumed invariant would change nothing an expression gives; whether a goal would hold is `["assuming", ..., ["not", goal]]`.
- Make every variable of a held rule its own. Every other question fixes the variables the rule around it binds, so a held rule could not depend on the answer, and the same rule asked in plain code with the answer's values in place would give something else.
- Ask `assuming` about the database as it was while a change is followed. The copy would need the rows every relation it reads had before the change, which a followed group holds only while it is followed; deriving the group again and comparing is the rule the engine already has for a rule that may read anything.
- Keep the invariant an assumed rule that says two values are the same holds as. The same rule in the database refuses no assumed fact, since an assumed database keeps no invariants, so where the rule stood would decide what an assumption refuses.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `assuming-changes`: `fact-retract-rule`. "A change of `assuming` is a `fact`, `retract`, or `rule` form, made as that form makes it on its own: `["assuming", ["rule", head, ...body], expression]` adds the rule, and a `retract` takes back the rules and invariants it names as well as facts, so `["assuming", ["retract", ["rule", head, ...body]], expression]` asks what would hold without the rule."
- Holds when Lion is run: `retract-rule-beside-facts-refused` is `no-change`. "A `retract` of facts and rules is one change, and a rule that asks `assuming` is derived again and compared after a change, as one that holds a function from the host is."
- Holds when Lion is run: rule `all-or-nothing-changes` holds. "A `retract` of facts and rules is one change, and a rule that asks `assuming` is derived again and compared after a change, as one that holds a function from the host is."
- Holds when Lion is run: `rule-asking-assuming-after-fact-change` is `up-to-date`. "A `retract` of facts and rules is one change, and a rule that asks `assuming` is derived again and compared after a change, as one that holds a function from the host is."
- Holds when Lion is run: rule `unfollowed-relations-derived-again` holds. "A `retract` of facts and rules is one change, and a rule that asks `assuming` is derived again and compared after a change, as one that holds a function from the host is."
- Stated, not checked by running Lion: `core-code-lines-added` is 114. "Measured against the change before it: 15,207 code lines where it had 15,093, 1,727 functions where it had 1,713, and no new special form, library function, kind of error, or message; the grid has 979 cells like plain code where it had 947, and the same 3 exceptions. Over two runs of `bun run bench` every benchmark read 0.87 to 1.24 of the earlier time, and the two that read slowest, every path on a 150 chain and 300 rules added one form at a time, read 0.97 to 1.06 and 0.91 to 1.06 when run alone three times. Every workload of `bun run scale` grows at most as the facts do; retracting facts 100 per form, which a first version of `retract` slowed to 0.87 by working out rules it was not given, reads 0.96 to 0.99 at 100,000 facts."
- Holds when Lion is run: `assuming-rule-retraction` is `possible`. "A change of `assuming` is a `fact`, `retract`, or `rule` form, made as that form makes it on its own: `["assuming", ["rule", head, ...body], expression]` adds the rule, and a `retract` takes back the rules and invariants it names as well as facts, so `["assuming", ["retract", ["rule", head, ...body]], expression]` asks what would hold without the rule."
- Holds when Lion is run: `assuming-rule-change` is `possible`. "A change of `assuming` is a `fact`, `retract`, or `rule` form, made as that form makes it on its own: `["assuming", ["rule", head, ...body], expression]` adds the rule, and a `retract` takes back the rules and invariants it names as well as facts, so `["assuming", ["retract", ["rule", head, ...body]], expression]` asks what would hold without the rule."
- Holds when Lion is run: `assuming-refused-change-database` is `unchanged`. "A rule or invariant form there is held, never made: its parts are evaluated as the form would evaluate them, and the database does not change, also when the question is refused."
- Holds when Lion is run: rule `assuming-is-a-question` holds. "A rule or invariant form there is held, never made: its parts are evaluated as the form would evaluate them, and the database does not change, also when the question is refused."
- Holds when Lion is run: `assuming-equality-rule-invariant` is `not-kept`. "No invariant refuses an assumed change, not even the one an assumed rule that says two values are the same holds as, which the same rule in the database does not hold either for an assumed fact."
- Stated, not checked by running Lion: decided `held-rule-variables`: `question-scope`. "In a rule, the variables of a held rule that the rule around it binds take the answer's values, and every other one is the held rule's own, as for every question."
- Holds when Lion is run: rule `question-variables-scoped` holds. "In a rule, the variables of a held rule that the rule around it binds take the answer's values, and every other one is the held rule's own, as for every question."
- Holds when Lion is run: `assuming-held-rule-outer-variables` is `bound`. "In a rule, the variables of a held rule that the rule around it binds take the answer's values, and every other one is the held rule's own, as for every question."

<a id="held-rule-variables"></a>

## held-rule-variables

Now: `question-scope`.

- 2026-11-19 `held-rule-variables`: `question-scope` over `held-rule-own`: "In a rule, the variables of a held rule that the rule around it binds take the answer's values, and every other one is the held rule's own, as for every question." (`assuming-rules.json`)

<a id="analysis-strings"></a>

## analysis-strings

Now: `read-by-scope`.

- 2026-11-19 `analysis-strings`: `read-by-scope` over `reference-candidate`, `read-by-running`: "`analyze(expression, environment)` reads a program as a run with that environment reads it, by the same scopes, found by the functions the evaluator finds them by: `definedIn`, `declaredIn`, and `bodyNames`, with `nameOrString` for a misspelled name." (`analysis-reads-by-scope.json`)

<a id="analysis-reads-by-scope"></a>

### The analysis reads every string by the scopes the evaluator reads it by, and the graph editor shows what each one means

Recorded 2026-11-19 in `history/notes/analysis-reads-by-scope.json`.

**Context.** A string's meaning is settled by the scopes it is written in, before it runs (see the decision that a string means what the scopes it is written in declare). The analysis the graph editor is built on predated that rule: it marked every string a `reference-candidate`, a guess, and the editor showed each one as a "symbol reference" that could be "lookup or text". So the editor could not say which strings are names, it called a define's name a "global identifier" though a define binds in its body, and a misspelled `module/name`, or a `set!` of a name nothing binds, was found only by running.

**Decision.** `analyze(expression, environment)` reads a program as a run with that environment reads it, by the same scopes, found by the functions the evaluator finds them by: `definedIn`, `declaredIn`, and `bodyNames`, with `nameOrString` for a misspelled name. Each string has a `meaning`: a `name` or a `binding`, with the binding it means or makes (a `parameter`, a `define` in a lambda's body or at the top, a `relation`, a `schema`, or the `environment`'s, with the pointers of the strings that bind it), a `logic-variable`, `data`, `unbound` where only a name can stand and nothing binds one, a `form`'s name, or the `keyword` `else`. A part that fails when it runs, a malformed form or an unbound name, has a `diagnostic`: the message of the error the run fails with. The parts a form reads as written, a relation's columns and the options of a relation, query, or invariant, are `quoted`, as what is inside `quote` is. The `relationships` field, with its `reference-candidate` and `definition` kinds, is gone. The graph editor analyzes a program with the environment its runs bind and shows under each string what it means there; selecting a name or a binding outlines the binding and every string that means it.

**Consequences.** Properties in `analysis/tests/analyze.test.ts` check the analysis against the evaluator, never against itself: a generated program gives the same after every binding the analysis finds is renamed at every string it says means that binding, and every string it says is data is quoted; a string in a lambda evaluates to the parameter, library value, logic variable, data, or error the analysis says; and every `MalformedFormError` or `UnboundNameError` a run fails with is one the analysis flags with the same message. Ten mutations of the analysis are each caught. The editor's own property checks its reading against runs in the editor's environment. Measured against the commit before it: 15,488 code lines where it has 15,093 (+2.6%), all of it the analysis's reading of scopes, and one message fewer, since `set!` and the model interpreter now build its error in one place; no special form, library function, kind of error, or grid exception changed, and no step of evaluation did either. Two places where the evaluator itself departs from reading by scope were found, and are left to a change of their own: a logic form compiles its parts when it runs, so a name `eval` binds later turns data into a name inside `find` or a rule where plain code keeps it data; and `retract` takes back a `rule` form of any shape, which the analysis flags as malformed.

**Alternatives considered.**

- Keep marking every string a reference candidate, and let the editor guess. A guess cannot say which strings are names, and it shows the same string the same way where the evaluator reads it two ways.
- Learn what each string means by running the program. A run never reaches code that does not run, such as a lambda nobody calls, and a run has effects. The scopes are settled before anything runs, so reading them needs no run.
- Write a scope analysis of the editor's own. Two readings drift apart. The analysis asks the evaluator's own functions what each scope declares, and properties check what it says against runs.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `analysis-strings`: `read-by-scope`. "`analyze(expression, environment)` reads a program as a run with that environment reads it, by the same scopes, found by the functions the evaluator finds them by: `definedIn`, `declaredIn`, and `bodyNames`, with `nameOrString` for a misspelled name."
- Holds when Lion is run: rule `analysis-reads-as-evaluator` holds. "`analyze(expression, environment)` reads a program as a run with that environment reads it, by the same scopes, found by the functions the evaluator finds them by: `definedIn`, `declaredIn`, and `bodyNames`, with `nameOrString` for a misspelled name."
- Holds when Lion is run: `analyze-environment` exists. "`analyze(expression, environment)` reads a program as a run with that environment reads it, by the same scopes, found by the functions the evaluator finds them by: `definedIn`, `declaredIn`, and `bodyNames`, with `nameOrString` for a misspelled name."
- Holds when Lion is run: `analyze-string` is `read-by-scope`. "Each string has a `meaning`: a `name` or a `binding`, with the binding it means or makes (a `parameter`, a `define` in a lambda's body or at the top, a `relation`, a `schema`, or the `environment`'s, with the pointers of the strings that bind it), a `logic-variable`, `data`, `unbound` where only a name can stand and nothing binds one, a `form`'s name, or the `keyword` `else`."
- Holds when Lion is run: `analysis-string-meaning` exists. "Each string has a `meaning`: a `name` or a `binding`, with the binding it means or makes (a `parameter`, a `define` in a lambda's body or at the top, a `relation`, a `schema`, or the `environment`'s, with the pointers of the strings that bind it), a `logic-variable`, `data`, `unbound` where only a name can stand and nothing binds one, a `form`'s name, or the `keyword` `else`."
- Holds when Lion is run: `analysis-relationships` is removed. "The `relationships` field, with its `reference-candidate` and `definition` kinds, is gone."
- Holds when Lion is run: `editor-string-meanings` exists. "The graph editor analyzes a program with the environment its runs bind and shows under each string what it means there; selecting a name or a binding outlines the binding and every string that means it."

<a id="call-head-name"></a>

## call-head-name

Now: `name-looked-up-where-the-call-runs`.

- 2026-11-19 `call-head-name`: `name-looked-up-where-the-call-runs` over `settled-by-scope-as-data`, `database-names-anywhere`: "The first element of an array names what the array does, so a string there is a name and never data: one that no scope declares is looked up where the call runs, among the bindings the run has by then. A relation or function that code `eval` ran has bound is called, in plain code and in a rule, query, or `find` alike: after `["eval", ["quote", ["relation", "visited", ["city"]]]]`, `["find", "?c", ["visited", "?c"]]` asks the relation, while the string `"visited"` anywhere else is data." (`logic-forms-read-by-scope.json`)

<a id="logic-forms-read-by-scope"></a>

### Logic forms, forms that wait, and code that `eval` runs read strings by the scopes they are written in

Recorded 2026-11-19 in `history/notes/logic-forms-read-by-scope.json`.

**Context.** Once a string meant what the scopes it is written in declare, plain code kept data as data, but a logic form did not. After `["eval", ["quote", ["define", "later", 5]]]`, the string `"later"` was `"later"` in plain code and 5 in `["find", "?v", ["=", "?v", "later"]]`, because a logic form compiled its parts when it ran, and a run's scope was the environment itself, which `eval` had bound the name in by then. A cond or match that waits kept every name the environment bound, so a rule saved in a snapshot loaded with another meaning. And code that `eval` runs declared nothing it defined: `["eval", ["quote", ["begin", ["define", "g", ["lambda", [], 1]], ["g"]]]]` failed, since `["g"]` was compiled while `g` was data. The graph editor's session found the first while it checked its reading of strings against runs. Reading logic forms by their scopes then broke a pattern the record's own probes use: code that `eval` runs declares relations, such as a snapshot loaded under new names, and the program asks them by name after it. Those calls had worked only because logic forms read the environment as it was when they ran.

**Decision.** The parts of a logic form are read by the scope the form is written in, as plain code is: a `find`, a `rule`, a `fact`, a `query`, an `assuming`, and every other form that reads or changes the database compiles its parts there, so a string means in them what it means in plain code beside them. A scope keeps the names it declared when code was compiled in it: a name that code `eval` runs binds later is not among them, also when compiled code asks its scope while it runs, as a form that waits does when it keeps the values of the names it reads. Code that `eval` runs is a program: it declares the names it defines, in the body `eval` stands in, and the relations and schemas it declares, from its start. The first element of an array names what the array does, so a string there is a name and never data: one that no scope declares is looked up where the call runs, among the bindings the run has by then. A relation or function that code `eval` ran has bound is called, in plain code and in a rule, query, or `find` alike: after `["eval", ["quote", ["relation", "visited", ["city"]]]]`, `["find", "?c", ["visited", "?c"]]` asks the relation, while the string `"visited"` anywhere else is data.

**Consequences.** `partIn` in `special-forms/logic.ts` compiles a form's parts in its scope, once each; `asWritten` in `environment.ts` is a scope as it was when code was compiled, which counts the bindings each frame had, since bindings are never taken away; `run`, `evaluate`, `eval`, and a lambda compiled when it is first called compile in it; a lambda keeps the scope it is written in, so a waiting form and a lambda a rule holds keep only the names that scope declares. Properties in `evaluation/tests/scopes.test.ts` check that a string gives in a `find`, a rule, a waiting rule after a snapshot, a `fact`, an `assuming`, a lambda, and a `query` what it gives in plain code, with the name bound by `eval` after compiling and with it declared, and that code run by `eval` gives what the same code run as a program gives. The analysis that the graph editor shows reads the head of a call as the evaluator does: a string there that no scope declares is `unbound`, a name nothing binds where it is written, and not data.

**Alternatives considered.**

- Compile every part of a logic form when the form is compiled. Which parts a form evaluates, and how, is the form's to say as it runs: a `retract` holds a rule form and evaluates its parts, and an `assuming` holds its changes. A scope that shows the names as they were written gives every part the same reading whenever it is compiled.
- Copy the names a scope declares each time code is compiled. A run's scope holds every library name, so each `eval` would copy hundreds of names; counting the bindings a frame had reads the same at no cost until something binds more.
- Leave code that `eval` runs without declarations of its own. A program run by `eval` would mean something else than the same program run on its own: its functions could not call each other.
- Let a relation or schema be a name, wherever no scope declares it, from when the database declares it. It would be a second rule for strings, by the kind of value bound, and a relation bound later would turn data into a name. The head of a call is never data, so looking its name up where the call runs changes no program that ran, and needs no rule of its own.
- Keep every string settled by scope, the head of a call too, and have such programs ask in a later run. Code that loads relations with `eval` and asks them would stop working, and a goal over a relation name that became data would wait instead of failing, so some programs would give other answers without an error.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `logic-form-strings`: `written-scope`. "The parts of a logic form are read by the scope the form is written in, as plain code is: a `find`, a `rule`, a `fact`, a `query`, an `assuming`, and every other form that reads or changes the database compiles its parts there, so a string means in them what it means in plain code beside them. A scope keeps the names it declared when code was compiled in it: a name that code `eval` runs binds later is not among them, also when compiled code asks its scope while it runs, as a form that waits does when it keeps the values of the names it reads. Code that `eval` runs is a program: it declares the names it defines, in the body `eval` stands in, and the relations and schemas it declares, from its start. The first element of an array names what the array does, so a string there is a name and never data: one that no scope declares is looked up where the call runs, among the bindings the run has by then. A relation or function that code `eval` ran has bound is called, in plain code and in a rule, query, or `find` alike: after `["eval", ["quote", ["relation", "visited", ["city"]]]]`, `["find", "?c", ["visited", "?c"]]` asks the relation, while the string `"visited"` anywhere else is data."
- Holds when Lion is run: rule `strings-settled-by-scope` holds. "The parts of a logic form are read by the scope the form is written in, as plain code is: a `find`, a `rule`, a `fact`, a `query`, an `assuming`, and every other form that reads or changes the database compiles its parts there, so a string means in them what it means in plain code beside them. A scope keeps the names it declared when code was compiled in it: a name that code `eval` runs binds later is not among them, also when compiled code asks its scope while it runs, as a form that waits does when it keeps the values of the names it reads. Code that `eval` runs is a program: it declares the names it defines, in the body `eval` stands in, and the relations and schemas it declares, from its start. The first element of an array names what the array does, so a string there is a name and never data: one that no scope declares is looked up where the call runs, among the bindings the run has by then. A relation or function that code `eval` ran has bound is called, in plain code and in a rule, query, or `find` alike: after `["eval", ["quote", ["relation", "visited", ["city"]]]]`, `["find", "?c", ["visited", "?c"]]` asks the relation, while the string `"visited"` anywhere else is data."
- Holds when Lion is run: `string-in-find-bound-after-compile` is `data`. "The parts of a logic form are read by the scope the form is written in, as plain code is: a `find`, a `rule`, a `fact`, a `query`, an `assuming`, and every other form that reads or changes the database compiles its parts there, so a string means in them what it means in plain code beside them. A scope keeps the names it declared when code was compiled in it: a name that code `eval` runs binds later is not among them, also when compiled code asks its scope while it runs, as a form that waits does when it keeps the values of the names it reads. Code that `eval` runs is a program: it declares the names it defines, in the body `eval` stands in, and the relations and schemas it declares, from its start. The first element of an array names what the array does, so a string there is a name and never data: one that no scope declares is looked up where the call runs, among the bindings the run has by then. A relation or function that code `eval` ran has bound is called, in plain code and in a rule, query, or `find` alike: after `["eval", ["quote", ["relation", "visited", ["city"]]]]`, `["find", "?c", ["visited", "?c"]]` asks the relation, while the string `"visited"` anywhere else is data."
- Stated, not checked by running Lion: decided `eval-code-declarations`: `declares-its-definitions`. "The parts of a logic form are read by the scope the form is written in, as plain code is: a `find`, a `rule`, a `fact`, a `query`, an `assuming`, and every other form that reads or changes the database compiles its parts there, so a string means in them what it means in plain code beside them. A scope keeps the names it declared when code was compiled in it: a name that code `eval` runs binds later is not among them, also when compiled code asks its scope while it runs, as a form that waits does when it keeps the values of the names it reads. Code that `eval` runs is a program: it declares the names it defines, in the body `eval` stands in, and the relations and schemas it declares, from its start. The first element of an array names what the array does, so a string there is a name and never data: one that no scope declares is looked up where the call runs, among the bindings the run has by then. A relation or function that code `eval` ran has bound is called, in plain code and in a rule, query, or `find` alike: after `["eval", ["quote", ["relation", "visited", ["city"]]]]`, `["find", "?c", ["visited", "?c"]]` asks the relation, while the string `"visited"` anywhere else is data."
- Holds when Lion is run: `eval-code-own-definitions` is `declared`. "The parts of a logic form are read by the scope the form is written in, as plain code is: a `find`, a `rule`, a `fact`, a `query`, an `assuming`, and every other form that reads or changes the database compiles its parts there, so a string means in them what it means in plain code beside them. A scope keeps the names it declared when code was compiled in it: a name that code `eval` runs binds later is not among them, also when compiled code asks its scope while it runs, as a form that waits does when it keeps the values of the names it reads. Code that `eval` runs is a program: it declares the names it defines, in the body `eval` stands in, and the relations and schemas it declares, from its start. The first element of an array names what the array does, so a string there is a name and never data: one that no scope declares is looked up where the call runs, among the bindings the run has by then. A relation or function that code `eval` ran has bound is called, in plain code and in a rule, query, or `find` alike: after `["eval", ["quote", ["relation", "visited", ["city"]]]]`, `["find", "?c", ["visited", "?c"]]` asks the relation, while the string `"visited"` anywhere else is data."
- Stated, not checked by running Lion: decided `call-head-name`: `name-looked-up-where-the-call-runs`. "The first element of an array names what the array does, so a string there is a name and never data: one that no scope declares is looked up where the call runs, among the bindings the run has by then. A relation or function that code `eval` ran has bound is called, in plain code and in a rule, query, or `find` alike: after `["eval", ["quote", ["relation", "visited", ["city"]]]]`, `["find", "?c", ["visited", "?c"]]` asks the relation, while the string `"visited"` anywhere else is data."
- Holds when Lion is run: `eval-declared-relation-asked-later` is `asked`. "The first element of an array names what the array does, so a string there is a name and never data: one that no scope declares is looked up where the call runs, among the bindings the run has by then. A relation or function that code `eval` ran has bound is called, in plain code and in a rule, query, or `find` alike: after `["eval", ["quote", ["relation", "visited", ["city"]]]]`, `["find", "?c", ["visited", "?c"]]` asks the relation, while the string `"visited"` anywhere else is data."

<a id="eval-code-declarations"></a>

## eval-code-declarations

Now: `declares-its-definitions`.

- 2026-11-19 `eval-code-declarations`: `declares-its-definitions` over `compiled-as-is`: "The parts of a logic form are read by the scope the form is written in, as plain code is: a `find`, a `rule`, a `fact`, a `query`, an `assuming`, and every other form that reads or changes the database compiles its parts there, so a string means in them what it means in plain code beside them. A scope keeps the names it declared when code was compiled in it: a name that code `eval` runs binds later is not among them, also when compiled code asks its scope while it runs, as a form that waits does when it keeps the values of the names it reads. Code that `eval` runs is a program: it declares the names it defines, in the body `eval` stands in, and the relations and schemas it declares, from its start. The first element of an array names what the array does, so a string there is a name and never data: one that no scope declares is looked up where the call runs, among the bindings the run has by then. A relation or function that code `eval` ran has bound is called, in plain code and in a rule, query, or `find` alike: after `["eval", ["quote", ["relation", "visited", ["city"]]]]`, `["find", "?c", ["visited", "?c"]]` asks the relation, while the string `"visited"` anywhere else is data." (`logic-forms-read-by-scope.json`)

<a id="form-name-definition-in-own-body"></a>

## form-name-definition-in-own-body

Now: `error-that-says-why`.

- 2026-11-19 `form-name-definition-in-own-body`: `error-that-says-why` over `definition-stays-the-form`: "A body that defines the name of a form it uses fails, as R7RS Scheme makes such a definition an error: `["define", "define", 1]` calls the name it defines, which the body declares from its start and which has no value yet. It fails with `UndefinedYetError`, whose message says that the body defines the form's name, so an array that starts with it calls that definition instead of being the form, and that the definition needs another name." (`form-name-definition.json`)

<a id="form-name-definition"></a>

### A body cannot define the name of a form it uses

Recorded 2026-11-19 in `history/notes/form-name-definition.json`.

**Context.** A body declares what it defines from its start, and a binding of a form's name makes an array that starts with it a call where the binding is in scope. So `["define", "define", 1]` is a call of the name it defines, read before it has a value, and failed with the message for any name read early, which told the reader to define it first or quote it, neither of which helps.

**Decision.** A body that defines the name of a form it uses fails, as R7RS Scheme makes such a definition an error: `["define", "define", 1]` calls the name it defines, which the body declares from its start and which has no value yet. It fails with `UndefinedYetError`, whose message says that the body defines the form's name, so an array that starts with it calls that definition instead of being the form, and that the definition needs another name.

**Consequences.** Only the message changed: `UndefinedYetError` says why when the name is a form's. A property in `evaluation/tests/scopes.test.ts` checks, for every form's name, at the top and in a lambda, that a body that uses the form and then defines its name fails with that message.

**Alternatives considered.**

- Let a definition of a form's name stay that form, as Racket's internal definitions do. The body's other definitions would still turn into calls, so which forms of a body define would depend on their order, which a body that declares its definitions from its start does not.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `form-name-definition-in-own-body`: `error-that-says-why`. "A body that defines the name of a form it uses fails, as R7RS Scheme makes such a definition an error: `["define", "define", 1]` calls the name it defines, which the body declares from its start and which has no value yet. It fails with `UndefinedYetError`, whose message says that the body defines the form's name, so an array that starts with it calls that definition instead of being the form, and that the definition needs another name."
- Holds when Lion is run: `body-defines-define` is `says-why`. "A body that defines the name of a form it uses fails, as R7RS Scheme makes such a definition an error: `["define", "define", 1]` calls the name it defines, which the body declares from its start and which has no value yet. It fails with `UndefinedYetError`, whose message says that the body defines the form's name, so an array that starts with it calls that definition instead of being the form, and that the definition needs another name."

<a id="logic-form-strings"></a>

## logic-form-strings

Now: `written-scope`.

- 2026-11-19 `logic-form-strings`: `written-scope` over `running-scope`: "The parts of a logic form are read by the scope the form is written in, as plain code is: a `find`, a `rule`, a `fact`, a `query`, an `assuming`, and every other form that reads or changes the database compiles its parts there, so a string means in them what it means in plain code beside them. A scope keeps the names it declared when code was compiled in it: a name that code `eval` runs binds later is not among them, also when compiled code asks its scope while it runs, as a form that waits does when it keeps the values of the names it reads. Code that `eval` runs is a program: it declares the names it defines, in the body `eval` stands in, and the relations and schemas it declares, from its start. The first element of an array names what the array does, so a string there is a name and never data: one that no scope declares is looked up where the call runs, among the bindings the run has by then. A relation or function that code `eval` ran has bound is called, in plain code and in a rule, query, or `find` alike: after `["eval", ["quote", ["relation", "visited", ["city"]]]]`, `["find", "?c", ["visited", "?c"]]` asks the relation, while the string `"visited"` anywhere else is data." (`logic-forms-read-by-scope.json`)

<a id="sum-rounding"></a>

## sum-rounding

Now: `exact-sum`.

- 2026-11-19 `sum-rounding`: `nearest-exact-sum` over `added-as-values-come`, `added-in-sorted-order`: "`aggregate/sum` gives the number nearest the exact sum of its values, rounded once, as Python's `math.fsum` does, so the order the values come in never changes it: `["aggregate/sum", ["array/make", 1e16, 1, -1e16]]` is 1 in any order. `aggregate/mean` divides that sum. A rule that aggregates, a merge of the candidates of a key, and a call on a list give the same sum for the same values. It fails with `ArithmeticError` only when the exact sum is beyond every number, also where adding in order would pass the largest number on the way: `[1e308, 1e308, -1e308]` sums to 1e308." (`exact-sums.json`)
- 2026-11-21 `sum-rounding`: `exact-sum` over `nearest-exact-sum`, `added-as-values-come`, was `nearest-exact-sum`: "A sum is the exact sum in any order, which replaces the sum rounded once." (`exact-numbers.json`)

<a id="exact-numbers"></a>

### Every number is exact, so what the solver proves holds of plain code

Recorded 2026-11-21 in `history/notes/exact-numbers.json`.

**Context.** Lion's solver decided with exact rationals, but plain code computed with JavaScript's doubles, which can round where the solver does not. So the solver could prove a statement that Lion's own code breaks: it proved that no number between 0 and 1 changes when 0.2 is added and taken away, while plain code gives 0.10000000000000003 for 0.1; and that no integer from 2^53 up is unchanged by adding 1, while plain code gives 9007199254740992 for 2^53 + 1. The research run `exact-numbers` (research/runs/exact-numbers/) weighed nine ways out against Scheme, Racket, Lean, Dafny, ACL2, SMT-LIB, Python, and JSON, and ranked making every number exact first of everything left to build.

**Decision.** Every Lion number is exact: an integer of any size or a fraction, as Scheme's exact numbers are. A number written in a program or a database is the exact value its digits write, so 0.1 is one tenth and 9007199254740993 is itself; a JavaScript number a host passes stands for the decimal its shortest digits write. Arithmetic, sums, and means are exact: `["number/add", 0.1, 0.2]` is 0.3, `["number/add", 9007199254740991, 2]` is 9007199254740993, and `["number/divide", 1, 3]` is the fraction 1/3. A value is written as JSON with each number's digits, and a fraction no decimal writes, such as 1/3, has no JSON text: writing it fails with `ArithmeticError`, as Racket's JSON library refuses it, and `number/toString` writes it as `1/3`, which `number/fromString` reads back. A number read from text may have at most 4,300 digits, and a whole power at most as many, as Python limits the digits of an integer it reads. A power that is not whole gives the nearest double, read as its digits.

**Consequences.** Each number has one form: the JavaScript number whose shortest digits write it, when one does, and otherwise an exact rational kept once for each value, in `packages/core/src/numbers/exact.ts`, so equality is identity and hosts mostly see plain numbers. The solver reads numbers through the same rationals, so what it proves about numbers holds of what plain code computes. A sum is the exact sum in any order, which replaces the sum rounded once. Integers past 2^53 - 1 are no longer refused, and no sum or product overflows. `number/round` takes a number of decimal places. A snapshot writes 1/3 as `["number/divide", 1, 3]`, so it reads back exactly. The CLI, the website's examples, and the editor read programs with each number's digits, through `JSON.parse`'s source text, and refuse to print 1/3. A model of exact numbers estimated that adding decimals in Lion takes about 1.7 times as long. Lion's values are still JSON values with no undefined, NaN, or Infinity: dividing by zero still fails, and an overflow, which once failed, is now an exact number.

**Alternatives considered.**

- Scheme's exact and inexact numbers side by side, with 0.1 read as inexact. A decimal written in a program would still be a double, so a proof over decimals would still fail of plain code; exact numbers give all it gives.
- Decimal floating point, as Python's decimal module. A division rounds to a fixed number of digits, so 1/3 would round and proofs over division would fail.
- Keep doubles and have the solver refuse what they round. Sound, but it gives nothing exact numbers do not, and it leaves 0.1 + 0.2 as 0.30000000000000004.
- Keep doubles and have the solver reason about them bit for bit, as SMT-LIB's FloatingPoint theory does. Lion has no decision procedure for floating point, and proofs about doubles break the laws people prove with, such as associativity.
- Write 1/3 in JSON output as the expression that makes it, or as its nearest decimal. The first reads as a list where a number was meant, and the second loses the value; refusing says so, as Racket's JSON library does, and the message says how to round.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `exact-numbers`: `exact-rationals`. "Every Lion number is exact: an integer of any size or a fraction, as Scheme's exact numbers are."
- Holds when Lion is run: `number-from-string-past-exact-range` is `exact`. "`number/toString` writes it as `1/3`, which `number/fromString` reads back."
- Holds when Lion is run: `number-to-string-fraction` is `fraction-text`. "`number/toString` writes it as `1/3`, which `number/fromString` reads back."
- Holds when Lion is run: `json-of-fraction` is `error`. "A value is written as JSON with each number's digits, and a fraction no decimal writes, such as 1/3, has no JSON text: writing it fails with `ArithmeticError`, as Racket's JSON library refuses it, and `number/toString` writes it as `1/3`, which `number/fromString` reads back."
- Holds when Lion is run: `sum-exactly-rounded` is `exact`. "A sum is the exact sum in any order, which replaces the sum rounded once."
- Holds when Lion is run: `solver-proof-holds-of-plain-code` is `holds`. "The solver reads numbers through the same rationals, so what it proves about numbers holds of what plain code computes."
- Holds when Lion is run: `number-round-places` is `half-up`. "`number/round` takes a number of decimal places."
- Holds when Lion is run: `numbers/exact` exists. "Each number has one form: the JavaScript number whose shortest digits write it, when one does, and otherwise an exact rational kept once for each value, in `packages/core/src/numbers/exact.ts`, so equality is identity and hosts mostly see plain numbers."
- Holds when Lion is run: rule `values-are-json` holds. "Lion's values are still JSON values with no undefined, NaN, or Infinity: dividing by zero still fails, and an overflow, which once failed, is now an exact number."
- Stated, not checked by running Lion: decided `sum-rounding`: `exact-sum`. "A sum is the exact sum in any order, which replaces the sum rounded once."
- Holds when Lion is run: `decimal-sum` is `exact`. "Arithmetic, sums, and means are exact: `["number/add", 0.1, 0.2]` is 0.3, `["number/add", 9007199254740991, 2]` is 9007199254740993, and `["number/divide", 1, 3]` is the fraction 1/3."
- Holds when Lion is run: `integer-arithmetic-past-exact-range` is `exact`. "Arithmetic, sums, and means are exact: `["number/add", 0.1, 0.2]` is 0.3, `["number/add", 9007199254740991, 2]` is 9007199254740993, and `["number/divide", 1, 3]` is the fraction 1/3."
- Holds when Lion is run: `integer-division-fraction` is `exact`. "Arithmetic, sums, and means are exact: `["number/add", 0.1, 0.2]` is 0.3, `["number/add", 9007199254740991, 2]` is 9007199254740993, and `["number/divide", 1, 3]` is the fraction 1/3."
- Holds when Lion is run: `float-arithmetic-past-exact-range` is `exact`. "Integers past 2^53 - 1 are no longer refused, and no sum or product overflows."
- Holds when Lion is run: `number-overflow` is `exact`. "Integers past 2^53 - 1 are no longer refused, and no sum or product overflows."
- Holds when Lion is run: `aggregate-sum-non-finite` is `exact`. "Integers past 2^53 - 1 are no longer refused, and no sum or product overflows."
- Stated, not checked by running Lion: `integer-literal-past-exact-range` is `exact`. "A number written in a program or a database is the exact value its digits write, so 0.1 is one tenth and 9007199254740993 is itself; a JavaScript number a host passes stands for the decimal its shortest digits write."

<a id="exact-sums"></a>

### A sum is rounded once, so the order of its values never changes it

Recorded 2026-11-19 in `history/notes/exact-sums.json`.

**Context.** A rule's matches and a key's candidates come in no order the program can see, but `aggregate/sum` added them one at a time, so a sum of numbers that are not whole depended on the order: a rule added its matches sorted, and a merge and a call on a list in the order they came, so the same values could sum to 0.3333333333333333 or 0.33333333333333326. A property that compared a rule's sum with a model that added the facts in order failed now and then for that reason.

**Decision.** `aggregate/sum` gives the number nearest the exact sum of its values, rounded once, as Python's `math.fsum` does, so the order the values come in never changes it: `["aggregate/sum", ["array/make", 1e16, 1, -1e16]]` is 1 in any order. `aggregate/mean` divides that sum. A rule that aggregates, a merge of the candidates of a key, and a call on a list give the same sum for the same values. It fails with `ArithmeticError` only when the exact sum is beyond every number, also where adding in order would pass the largest number on the way: `[1e308, 1e308, -1e308]` sums to 1e308.

**Consequences.** `logic/aggregates.ts` sums with Shewchuk's exact partials and rounds once, half to even; where a partial sum passes the largest number, it adds the values exactly as whole numbers instead. A property in `logic/tests/aggregates.test.ts` checks the sum against a model that adds the values exactly as whole numbers and rounds once, for a list, a rule, and a merge, with the facts in another order; the models of the other properties that sum use it too. Another property puts large numbers first, so adding in order would overflow, and checks the sum against the same model.

**Alternatives considered.**

- Add the values in sorted order. The sum would no longer depend on the order, but would still round at every step, so it would be another number than the exact sum rounded, and only as stable as the sort.
- Leave the sum as the matches come and compare sums with a tolerance in the tests. The tests would pass while Lion's answers still depended on an order the program cannot see.

**What it asserts, checked.**

- Replaced by a later word: decided `sum-rounding`: `nearest-exact-sum`. "`aggregate/sum` gives the number nearest the exact sum of its values, rounded once, as Python's `math.fsum` does, so the order the values come in never changes it: `["aggregate/sum", ["array/make", 1e16, 1, -1e16]]` is 1 in any order. `aggregate/mean` divides that sum. A rule that aggregates, a merge of the candidates of a key, and a call on a list give the same sum for the same values. It fails with `ArithmeticError` only when the exact sum is beyond every number, also where adding in order would pass the largest number on the way: `[1e308, 1e308, -1e308]` sums to 1e308."
- Replaced by a later word: `sum-exactly-rounded` is `nearest`. "`aggregate/sum` gives the number nearest the exact sum of its values, rounded once, as Python's `math.fsum` does, so the order the values come in never changes it: `["aggregate/sum", ["array/make", 1e16, 1, -1e16]]` is 1 in any order. `aggregate/mean` divides that sum. A rule that aggregates, a merge of the candidates of a key, and a call on a list give the same sum for the same values. It fails with `ArithmeticError` only when the exact sum is beyond every number, also where adding in order would pass the largest number on the way: `[1e308, 1e308, -1e308]` sums to 1e308."

<a id="research-page-engine"></a>

## research-page-engine

Now: `lion-command-worker`.

- 2026-11-19 `research-page-engine`: `lion-command-worker` over `bundled-engine`, `page-check-through-bundle`: "`build-explorer.mjs` asks the lion command the replay runs for it and puts it in the page, so the page, the model, and `page-check.json` run one Lion." (`research-page-runs-checking-lion.json`)

<a id="research-page-runs-checking-lion"></a>

### A research page runs the Lion of the lion command that checks it

Recorded 2026-11-19 in `history/notes/research-page-runs-checking-lion.json`.

**Context.** The research skill's page ran `assets/lion-engine.js`, a bundle of `@lionlang/core` that was rebuilt by hand at a release, while `page-check.json`, the model, and every check ran on the lion command. On 2026-11-19 the two disagreed: a page whose plan defined a name `rule` passed its check and failed in the browser, since the bundle still read `rule` as a form, and the bundle took `cond` conditions that are not true or false, which core now refuses. Outside this repository the published CLI that checks a page and the bundle the skill ships could differ the same way.

**Decision.** The lion command gives its own Lion for a browser: `lion worker` prints a Web Worker script, built with the command from the same core, that loads a saved database as `--database` does and runs programs against it. `build-explorer.mjs` asks the lion command the replay runs for it and puts it in the page, so the page, the model, and `page-check.json` run one Lion. The skill carries no engine of its own: `assets/lion-engine.js` and `scripts/engine.ts` are gone, and nothing needs rebuilding after a change to core.

**Consequences.** Building a page needs a lion command that has `lion worker`, which the CLI has after 0.13.1; until a release has it, a page built outside this repository needs `LION_CLI` to name a built CLI. A property in `packages/cli/src/tests/worker.test.ts` checks that the worker answers every program as the lion command does, against the same saved database, among them a definition named as a form and a condition that is not true or false; run on the old bundle, it fails at once on `["begin", ["define", "rule", 0], "rule"]`. A property of the skill checks that the page carries exactly what its lion command gives for `lion worker`, and that no page is built when the command gives nothing. Run on the lion command's worker, the summary of `research/runs/lion-improvements/page.json` failed, as its check did, since it asked `cond` whether a count was true; the bundle had shown it, so the plan now asks whether the count is greater than 0.

**Alternatives considered.**

- Keep the bundle, and fail a test when it is not built from the core in the tree. Two engines would stay, every change to core would carry a new bundle, and outside this repository the published CLI that checks a page would still differ from the bundle the skill ships.
- Run the page check through the bundle instead of the lion command. The page and its check would agree, but the model would be built and checked by another Lion than the one the page shows, and the bundle would still be rebuilt by hand.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `research-page-engine`: `lion-command-worker`. "`build-explorer.mjs` asks the lion command the replay runs for it and puts it in the page, so the page, the model, and `page-check.json` run one Lion."
- Holds when Lion is run: rule `research-page-runs-checking-lion` holds. "A research page runs the Lion of the lion command that checks it"
- Stated, not checked by running Lion: rule `rebuild-research-engine-after-core-change` is withdrawn. "The skill carries no engine of its own: `assets/lion-engine.js` and `scripts/engine.ts` are gone, and nothing needs rebuilding after a change to core."
- Holds when Lion is run: `research-page-engine` is `lion-worker`. "`build-explorer.mjs` asks the lion command the replay runs for it and puts it in the page, so the page, the model, and `page-check.json` run one Lion."
- Stated, not checked by running Lion: `research-engine-core-version` is `lion-command`. "Building a page needs a lion command that has `lion worker`, which the CLI has after 0.13.1"
- Holds when Lion is run: `lion-worker` exists. "`lion worker` prints a Web Worker script, built with the command from the same core, that loads a saved database as `--database` does and runs programs against it."
- Holds when Lion is run: `research-engine-bundle` is removed. "The skill carries no engine of its own: `assets/lion-engine.js` and `scripts/engine.ts` are gone"

<a id="schema-binds-its-value"></a>

## schema-binds-its-value

Now: `list-finite-schemas`.

- 2026-11-19 `schema-binds-its-value`: `list-finite-schemas` over `schema-values-function`, `size-bounded-listing`, `written-order`: "When nothing else binds the value schema/fits? checks, and its schema can list the values it allows, the goal binds the value to each of them that fits, as in binds its element to each item of a list." (`schemas-list-their-values.json`)

<a id="schemas-list-their-values"></a>

### A schema stands for each value it allows: schema/fits? binds the value it checks when its schema can list them

Recorded 2026-11-19 in `history/notes/schemas-list-their-values.json`.

**Context.** A logic variable in a schema already stood for a value, so ['schema/fits?', value, schema] bound the variables in its schema. But the value it checks had to be bound by something else first: ['find', '?x', ['schema/fits?', '?x', ['schema/anyOf', 1, 2, 3]]] was refused with '?x must first be bound', though the schema allows exactly three values, and ['in', '?x', [1, 2, 3]] binds the same variable to the same values. The research run on formal verification found that this is what Lion lacks for bounded search: its programs could search every sequence of commands up to a bound in plain code, but no schema could give the inputs. The consolidation of every run put it first in the build order, as the half of a solver that lists finite domains, and as the oracle the solver will be checked against.

**Decision.** When nothing else binds the value schema/fits? checks, and its schema can list the values it allows, the goal binds the value to each of them that fits, as in binds its element to each item of a list. Data lists itself, a record or list of schemas every way of choosing its parts, with and without a key whose schema is optional, schema/anyOf what its schemas list, schema/allOf what its first schema that can list lists, a predicate the values it says it accepts, as value/boolean? says false and true and value/null? says null, and a named schema what its shape lists. A named schema met again at the same value adds nothing, as it fits nothing more there when checked. schema/arrayOf takes the most items a list may have as a second argument, and then lists every such list. Every value listed is checked against the schema by the rule every check follows, so the value takes exactly the values that fit. A schema lists its values only where no relation goal, '=', or 'in' can bind the value first, and at most 100,000 of them.

**Consequences.** Bounded search needs no program of its own: ['find', '?run', ['and', ['schema/fits?', '?run', ['schema/arrayOf', 'Move', 2]], test]] tries every run of at most two moves. A value in a rule head can come from a schema, and so can the rows of a rule, under not with exists, in a find, and after a snapshot, with the same answers. No program that worked changes: a body whose relation goals or tests bind a variable binds it the same way, since a schema lists only where nothing else can. A schema that cannot list its values, because it allows infinitely many, as value/integer? and schema/recordOf do, or is a predicate that does not say which it accepts, or names itself inside its values, still leaves the value unbound, and the message now says why. schema/arrayOf takes one or two arguments.

**Alternatives considered.**

- A function, schema/values, that gives the list of values a schema allows, to use with in. schema/fits? is already the goal that binds through a schema, and find already turns a goal's answers into a list, so a second way to say the same thing would add a function and a rule for when to use which.
- List every schema up to a size, integers and strings included. value/integer? allows infinitely many values of every size, so a size does not make it finite, and a listing that silently stops would make not claim that no value exists when only the listed ones were tried. Numbers will be bound by the constraints a question puts on them, which is the solver's half.
- Let a schema check bind its value where it is written, before the relation goals after it. A schema that allows many values would be listed where a relation could bind the value from a few rows, and could exceed the limit; goal order already never matters in Lion.
- A general bound on the size of a value, for any schema. A list's length is what bounded search over commands needs, it is what JSON Schema calls maxItems, and readers do not think of values in counts of their parts.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `schema-binds-its-value`: `list-finite-schemas`. "When nothing else binds the value schema/fits? checks, and its schema can list the values it allows, the goal binds the value to each of them that fits, as in binds its element to each item of a list."
- Holds when Lion is run: `schema-lists-its-values` is `lists`. "When nothing else binds the value schema/fits? checks, and its schema can list the values it allows, the goal binds the value to each of them that fits, as in binds its element to each item of a list."
- Holds when Lion is run: rule `schema-binds-its-value` holds. "When nothing else binds the value schema/fits? checks, and its schema can list the values it allows, the goal binds the value to each of them that fits, as in binds its element to each item of a list."
- Holds when Lion is run: `schema/arrayOf-most` exists. "schema/arrayOf takes the most items a list may have as a second argument, and then lists every such list."
- Holds when Lion is run: `schemas-listing-their-values` exists. "A schema lists its values only where no relation goal, '=', or 'in' can bind the value first, and at most 100,000 of them."

<a id="solve-typed-variables"></a>

## solve-typed-variables

Now: `exact-linear-decision-in-lion`.

- 2026-11-19 `solve-typed-variables`: `exact-linear-decision-in-lion` over `z3-in-webassembly`, `formula-terms`, `bounded-labelling`, `real-relaxation`, `limited-listing`: "The solver is Lion's own, with exact rationals: Fourier and Motzkin's method for numbers that may be any number, Pugh's Omega test for whole numbers." (`solve-typed-variables.json`)

<a id="solve-typed-variables"></a>

### A variable that a schema types and no goal binds is solved for: the filters about it become constraints, decided exactly in Lion

Recorded 2026-11-19 in `history/notes/solve-typed-variables.json`.

**Context.** Lion refused every filter over a variable no goal binds: 'Every variable in a rule head or a filter must first be bound by a relation goal, =, in, or schema/fits?'. So it could check the facts it had, and search every case up to a bound, but never ask about every value: not whether some whole number meets some constraints, nor prove that none does. The research run on formal verification ranked a solver for the values a question leaves open first of ten ideas, since proofs that every command keeps the invariants, invariant inference, proof certificates, and the CIRT run's schema inclusion all build on it. Step 1 let a schema that lists finitely many values bind the value it checks; this is the same rule for schemas whose values cannot be listed. The user allowed the rule change on 2026-11-19: 'you have my permission to change the documented rule that the solver build needs'.

**Decision.** A variable that a schema/fits? types with a schema that says what kind its values are, such as value/integer? or a record of such schemas, and that no relation goal, '=', or 'in' binds, stands for every value the schema allows. Every goal that waits only for such variables joins one step that runs after the goals its other variables need, and the solver decides it: sums of numbers times known numbers, comparisons, equality, and choices between cases, made by running the goals and the lambdas they call on symbolic values. The solver is Lion's own, with exact rationals: Fourier and Motzkin's method for numbers that may be any number, Pugh's Omega test for whole numbers. A goal the solver cannot decide, such as a product of two unknowns, a string function, or a question, waits for values: the step lists the values of the variables it needs from what the solver decides, and runs the goal on each, as plain code does; when they are infinitely many, it fails and names what the solver cannot reason about. The step binds the variables whose values make the answers, to each combination of values they take when those are finitely many, and fails, saying so, when they are infinitely many: every variable of the body in a query and a find, which give one answer or value for every match, and in a rule that aggregates, which combines one value from each; in any other rule, those its head shows. Variables nothing needs only need some values to exist, so exists asks whether one does and not proves that none does, for every value, and why explains a row with an example.

**Consequences.** The documented safety rule changes: a filter may use a variable that a schema types and no goal binds; a variable that nothing binds or types still fails as before. No program that worked changes, since the step runs only where the goals were stuck. A proof that every command keeps the invariants is now one Lion question with not and exists, over records whose fields a schema types, with the command's own lambda run on them. Bounded whole numbers no longer need a schema that lists each: their bounds are constraints, and a goal about them the solver cannot decide runs on each value they take. The solver reasons with exact numbers and plain code with floating-point numbers, which can round where the solver does not. A step gives at most 100,000 answers, splits into at most 4,096 cases, and makes at most 20,000 constraints, so every question ends soon. A number that may be any number and is tied to a whole number nothing needs counts as having infinitely many values when its range is an interval.

**Alternatives considered.**

- Z3 compiled to WebAssembly. It answers 'unknown' for some questions, which breaks one answer to every question, and it needs threads with SharedArrayBuffer, cross-origin headers in a browser, asynchronous calls, and Node rather than Bun, which Lion's tests run on.
- Formulas as values with a solver function, as Formulog does. It gives a subset of what solving the goals themselves gives, and asks programs to build formulas instead of writing the filters they already write.
- Whole numbers in a bounded range only, labelled one by one. It can check every value in a box but never prove a rule for every value, which the command proofs need.
- Treat whole numbers as numbers that may be any number. It can say a value exists where no whole one does: 2·x = 7 has a solution among the reals and none among whole numbers.
- List the answers of a variable with infinitely many values up to a limit. A list that silently stops would make a find look complete when it is not.
- Refuse every goal the solver cannot decide. A bounded question about a product of two unknowns, or about the string of a number, would fail where listing the same values succeeds, so where a filter stands would change its answer.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `solve-typed-variables`: `exact-linear-decision-in-lion`. "The solver is Lion's own, with exact rationals: Fourier and Motzkin's method for numbers that may be any number, Pugh's Omega test for whole numbers."
- Holds when Lion is run: rule `safe-rules` holds. "The documented safety rule changes: a filter may use a variable that a schema types and no goal binds; a variable that nothing binds or types still fails as before."
- Holds when Lion is run: `filter-typed-variable` is `solved`. "A variable that a schema/fits? types with a schema that says what kind its values are, such as value/integer? or a record of such schemas, and that no relation goal, '=', or 'in' binds, stands for every value the schema allows."
- Holds when Lion is run: rule `solved-questions` holds. "Variables nothing needs only need some values to exist, so exists asks whether one does and not proves that none does, for every value, and why explains a row with an example."
- Holds when Lion is run: `solving-typed-variables` exists. "Every goal that waits only for such variables joins one step that runs after the goals its other variables need, and the solver decides it"
- Holds when Lion is run: `solver-waiting-goal` is `solved`. "A goal the solver cannot decide, such as a product of two unknowns, a string function, or a question, waits for values"

<a id="eventually-rules"></a>

## eventually-rules

Now: `questions-over-run-states`.

- 2026-11-19 `eventually-rules`: `questions-over-run-states` over `temporal-forms`, `deferred-invariants`, `bounded-recursive-rules`: "A rule that must always hold is a question that no state of any run breaks it, one that must eventually hold a question that some state of every run meets it, and one checked at the end of every run a question about what array/reduce gives." (`eventually-rules.json`)

<a id="eventually-rules"></a>

### Rules about what must eventually happen are questions about the states of every run, which the solver decides for amounts of any size

Recorded 2026-11-19 in `history/notes/eventually-rules.json`.

**Context.** The formal-verification research ranked rules about what must eventually happen third of its ideas: Alchemy Verify checks one such rule at the end of every sequence of commands it explores. Lion's bounded search is the one schemas that list their values made: ['schema/arrayOf', 'Command', 3] stands for every run of up to three commands, and plain code folds a run with array/reduce. A rule that must eventually hold is about the states a run passes through, not only its last, and Lion had no way to get them. Rules cannot follow the states a step function computes: a rule that computes a new value in its head while recursing is refused, with a bound or without. And a run whose commands carry amounts no goal binds stopped at the solver, which ran no array function, so the amounts had to be listed from a box.

**Decision.** array/reductions gives every value array/reduce passes through, starting with the first, so a step function gives the states of a run; array/some? and array/every? say whether a function holds for some item and for each, stopping at the first that settles it, as Racket's ormap and andmap do. A rule that must always hold is a question that no state of any run breaks it, one that must eventually hold a question that some state of every run meets it, and one checked at the end of every run a question about what array/reduce gives. The solver runs array functions on a list of known length, such as one ['schema/arrayOf', schema, most] stands for, item by item, and in takes each of its items, so a check of every run of commands leaves the amounts the commands carry to the solver and covers every amount. A schema computed where it is written, such as one that holds a lambda or one a function is given, stands for its values as the same schema under a name does: listed when it can list them, solved for otherwise.

**Consequences.** No new form: the rules are questions Lion could already ask, over one new library function and two that any program can use. Which runs have run their course is the model's to say, as a goal about the run. The shortest run that breaks a rule is the least length a rule gives when the length is in its head and the run only in its body, and why shows a run of that length with amounts that break it. A step the solver cannot decide, such as one that multiplies two amounts, waits for listed values, so it needs the amounts bounded. why now explains a row the solver gave with the row's own values.

**Alternatives considered.**

- Temporal forms such as always and eventually. They name what a question over a run's states already says, and would need a meaning in every place a goal can stand.
- An invariant checked only at the end of a sequence of changes, as a deferred constraint is. Lion's database has no end of a sequence: each form is a change, an invariant already checks each form as a whole, and a run explored by the search is not a sequence of database changes.
- Rules that follow the states a step function computes, up to a depth. Lion refuses recursion that computes new values in a head because it may never finish, and a depth written as a filter is not a bound the check can see.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `eventually-rules`: `questions-over-run-states`. "A rule that must always hold is a question that no state of any run breaks it, one that must eventually hold a question that some state of every run meets it, and one checked at the end of every run a question about what array/reduce gives."
- Holds when Lion is run: `array/reductions` exists. "array/reductions gives every value array/reduce passes through, starting with the first, so a step function gives the states of a run"
- Holds when Lion is run: `array/some?` exists. "array/some? and array/every? say whether a function holds for some item and for each, stopping at the first that settles it, as Racket's ormap and andmap do."
- Holds when Lion is run: `array/every?` exists. "array/some? and array/every? say whether a function holds for some item and for each, stopping at the first that settles it, as Racket's ormap and andmap do."
- Holds when Lion is run: `solving-runs-of-commands` exists. "The solver runs array functions on a list of known length, such as one ['schema/arrayOf', schema, most] stands for, item by item, and in takes each of its items, so a check of every run of commands leaves the amounts the commands carry to the solver and covers every amount."
- Holds when Lion is run: `computed-schema-solved-for` is `solved`. "A schema computed where it is written, such as one that holds a lambda or one a function is given, stands for its values as the same schema under a name does: listed when it can list them, solved for otherwise."
- Holds when Lion is run: `why-solved-row-values` is `row-values`. "why now explains a row the solver gave with the row's own values."

<a id="command-proofs"></a>

## command-proofs

Now: `induction-as-a-question`.

- 2026-11-19 `command-proofs`: `induction-as-a-question` over `proof-form`, `database-state-proofs`, `outside-certificates`: "A proof that a command keeps a rule is a not over an exists of a typed state the rule allows, a typed command, and a next state that breaks the rule, with no new form" (`command-proofs.json`)

<a id="command-proofs"></a>

### A proof that every command keeps a rule is a question to the solver, and the solver's proofs come with certificates anyone can check

Recorded 2026-11-19 in `history/notes/command-proofs.json`.

**Context.** The formal-verification research ranked, after the solver, proofs that every command keeps the invariants, deciding when one schema includes another (the CIRT run's open idea), finding the invariants a proof needs, and certificates a small checker rechecks. With the solver working out every value a schema allows, and running a program's own lambdas, a proof by induction is a question Lion can already ask in the value model: is there a state the rule allows, and a command, whose next state breaks it? The solver could not run a lambda written inside a lambda, so a rule over a list of candidate rules failed, and it ran a library call with the wrong number of arguments, which plain code refuses. Its answer that no values exist came with no evidence a reader could check.

**Decision.** A proof that a command keeps a rule is a not over an exists of a typed state the rule allows, a typed command, and a next state that breaks the rule, with no new form; Houdini's search for the largest set of candidate rules that keeps itself is a few lines of Lion over the same question. The solver runs a lambda written where it runs, closed over the values it works out, by its body, and runs a library function only with as many arguments as the library says it takes. ['schema/includes?', a, b] says whether every value a allows fits b, decided exactly, by listing a's values or by the solver, and refused by name otherwise. Where the solver's step stopped a rule, why shows a certificate for each case the solver split the goals into: whole-number sums compared with 0 and steps that add earlier lines multiplied by whole numbers and, over whole numbers, tighten them, down to a false line, so plain arithmetic checks the proof.

**Consequences.** Proofs are about the value model, where a state is a record a schema types; a database's states are sets of facts, which the solver does not stand for, so a command given as changes to facts is checked by the bounded search, not proved. A case that only the Omega test's dark and grey shadows refute gets no certificate, and why shows none for it. schema/includes? refuses to say whether every number is a whole number, and anything about every string, since the solver can say a number is whole but not that it is not, and has no symbolic strings.

**Alternatives considered.**

- A proof form that names a state schema, a step, and invariants. It packages a question Lion can already ask, and would need a meaning wherever forms stand.
- Proofs over a database's facts, changed by assuming. The solver stands for values, not for sets of rows, so every state of a database is out of its reach; the bounded search checks such commands instead.
- Certificates from an outside proof checker, such as DRAT or Alethe. The solver's proofs are linear arithmetic, which Farkas' lemma and Chvátal–Gomory rounding certify in a few lines anyone can recheck, in Lion itself.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `command-proofs`: `induction-as-a-question`. "A proof that a command keeps a rule is a not over an exists of a typed state the rule allows, a typed command, and a next state that breaks the rule, with no new form"
- Holds when Lion is run: `schema/includes?` exists. "['schema/includes?', a, b] says whether every value a allows fits b, decided exactly, by listing a's values or by the solver, and refused by name otherwise."
- Holds when Lion is run: `solver-proof-certificates` exists. "Where the solver's step stopped a rule, why shows a certificate for each case the solver split the goals into"
- Holds when Lion is run: `solver-runs-closures` exists. "The solver runs a lambda written where it runs, closed over the values it works out, by its body"
- Holds when Lion is run: `solver-library-call-wrong-arguments` is `error`. "and runs a library function only with as many arguments as the library says it takes"
- Holds when Lion is run: `schema-includes-integer-in-number` is `included`. "['schema/includes?', a, b] says whether every value a allows fits b"

<a id="snapshot-form-order"></a>

## snapshot-form-order

Now: `rules-then-one-fact-form`.

- 2026-11-20 `snapshot-form-order`: `rules-then-one-fact-form` over `fact-form-per-relation-first`, `fact-form-per-relation-after-rules`, `load-without-checks`: "A snapshot writes the relations and schemas, then every rule, then one fact form with every fact, then the invariants." (`snapshot-rules-before-facts.json`)

<a id="snapshot-rules-before-facts"></a>

### A snapshot writes the rules, then every fact in one form, then the invariants

Recorded 2026-11-20 in `history/notes/snapshot-rules-before-facts.json`.

**Context.** A snapshot wrote each relation's facts in a fact form of its own, then each rule, then the invariants. Each form is a change checked on its own, and an equality rule is checked when it is added, so loading checked it against the facts and only the rules written before it. A database built rules first, such as twins a and b with mothers eve and fay registered for a, which an equality rule and the twins' rules make one only together, was saved and then failed to load with 'Adding this rule breaks an invariant'. The README said that loading checks invariants against the whole database. The weights session found this on 2026-11-20 and the user agreed to the change.

**Decision.** A snapshot writes the relations and schemas, then every rule, then one fact form with every fact, then the invariants. Loading it adds the rules to a database with no facts, then checks every fact once, as one change, against the whole program, and then the invariants, as the database the snapshot was taken of was checked when its facts came.

**Consequences.** A database whose facts hold only beside every rule loads as it was saved, and saving the loaded database gives the same program. A rule whose body holds with no facts, such as one of only not goals, is now added to a database with no facts; it is still checked, and refused only if it breaks a key or an invariant there. Programs that read a snapshot's forms find one fact form, after the rules.

**Alternatives considered.**

- A fact form per relation, before the rules, as before. The rules are then checked against facts without the rules that make them hold, so a valid database fails to load.
- The facts after the rules, in a form per relation. Facts of two relations that hold only together, such as a twin and a registered mother, would still be checked one relation at a time.
- Load a snapshot without checking it. A snapshot is ordinary Lion, and evaluating it as any program is evaluated is what makes it one.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `snapshot-form-order`: `rules-then-one-fact-form`. "A snapshot writes the relations and schemas, then every rule, then one fact form with every fact, then the invariants."

<a id="key-clash-told-from-rows"></a>

## key-clash-told-from-rows

Now: `rows-there-are`.

- 2026-11-20 `key-clash-told-from-rows`: `rows-there-are` over `derive-from-nothing`, `followed-run`, `no-rule`, `counts-by-rule`, `broken-group-again`: "A group whose rows break a key keeps them, exactly as deriving from nothing gives them, and keeps why: a question that reads the group, or a group derived from it, fails with it at once. The clash is told from the rows there are" (`key-clash-told-from-rows.json`)

<a id="key-clash-told-from-rows"></a>

### Rows that break a key are kept, and the clash is told from the rows there are

Recorded 2026-11-20 in `history/notes/key-clash-told-from-rows.json`.

**Context.** A change whose rows break a key, such as a twin of two registered mothers, was refused by an invariant that derived every group from nothing to find the clash again. The message named the rule that gave a row as the run that derived it saw it, and a run that followed a change saw only the rules of the rows that change gave. So telling the clash from the followed run was fast but could name another rule, or none, than a database that derived nothing; naming no rule was the other way to be fast. Refusing such a twin 20 times, and asking a mother after each, took 8.0 s among 10,000 people and over 60 s among 100,000. The user asked for both: fast, and a message that names a rule exactly as a database that derived nothing names it.

**Decision.** A group whose rows break a key keeps them, exactly as deriving from nothing gives them, and keeps why: a question that reads the group, or a group derived from it, fails with it at once. The clash is told from the rows there are: of the pairs of rows that hold with one key, the one whose rows sort first; of its two rows, the one a rule gives now, or the one that sorts later when rules give both; and of the rules that give it, the one whose written form sorts first. Which rules give a row is found when a clash is told, by asking each rule's body with the row's values, as why does, and through the rows that became it when a key or an equality rule made a value in them one with another. A change is followed past the group: a group that reads it is set aside as it was, and every other group is brought up to date. A refused change is followed back through the same model, and a kept one forgets the groups it set aside.

**Consequences.** Refusing a twin of two registered mothers 20 times, and asking a mother after each, takes about 20 ms whatever the number of people. A question about rows that break a key fails at once after the first time, and the next change is followed through them. Where a fact sorts between two rows that rules give with its key, the clash told is the pair whose rows sort first, where it was the pair whose held row sorted first. The rule named is one that gives the row now, where it was one that gave it during the derivation. A lookup that binds every column of a relation reads the row by its key, so asking a rule's body with a row's values builds no index.

**Alternatives considered.**

- Derive every group from nothing to tell the clash, as before. Exact, but a refusal costs a derivation of everything: 8.0 s for 20 refusals among 10,000 people, and over 60 s among 100,000.
- Tell the clash from the run that followed the change. Fast, but a followed run knows only the rules of the rows it gave, so it blamed another rule, or none, than a database that derived nothing.
- Name no rule in the message. Fast and exact, but the message would no longer say which rule to look at.
- Count each row's candidates by rule, kept up to date. Exact and cheap to read, but every row of a keyed relation would carry a count per rule through every change, and a row a merge gave would have to follow the rules of each row that became it. The rows already hold what telling a clash needs.
- Derive only the broken group again, on top of the model set aside. Exact, but the group that breaks a key is usually the large one, so it costs nearly what deriving everything does.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `key-clash-told-from-rows`: `rows-there-are`. "A group whose rows break a key keeps them, exactly as deriving from nothing gives them, and keeps why: a question that reads the group, or a group derived from it, fails with it at once. The clash is told from the rows there are"
- Holds when Lion is run: `key-clash-pair-told` is `rows-that-sort-first`. "of the pairs of rows that hold with one key, the one whose rows sort first"
- Holds when Lion is run: `key-clash-rule-named` is `gives-now`. "of the rules that give it, the one whose written form sorts first. Which rules give a row is found when a clash is told, by asking each rule's body with the row's values"
- Holds when Lion is run: `derived-rows-after-a-change-a-key-refuses` is `followed-back`. "A refused change is followed back through the same model"
- Holds when Lion is run: `derived-rows-after-a-kept-change-whose-rows-break-a-key` is `kept`. "A group whose rows break a key keeps them"

<a id="callback-arity"></a>

## callback-arity

Now: `as-many-as-it-takes`.

- 2026-11-20 `callback-arity`: `as-many-as-it-takes` over `all-host-arguments`: "`func/callback`, where host code meets a Lion function, gives the function as many of the host's arguments as it takes" (`lambda-takes-its-parameters.json`)

<a id="set-in-rule-bodies"></a>

## set-in-rule-bodies

Now: `refused-for-outside-bindings`.

- 2026-11-20 `set-in-rule-bodies`: `refused-for-outside-bindings` over `allowed`, `refused-everywhere`, `run-per-row`: "While a rule, query, or find is written or run, `set!` fails when the binding it would change was made before that began" (`set-where-the-engine-orders.json`)

<a id="set-where-the-engine-orders"></a>

### set! fails where the engine chooses the order, for a binding made outside

Recorded 2026-11-20 in `history/notes/set-where-the-engine-orders.json`.

**Context.** A rule body runs once when the rule is written, and a query or find runs its parts when and as often as the engine chooses. So a function that changes a binding with `set!`, called from a rule body over three items, gave all three one number, and the count moved by one; in plain code it numbered them 1, 2, and 3. The logic forms page said only that a call "may be computed when the rule is written, which changes nothing but when a side effect happens". The Clef run (`research/runs/clef/`) found it, against Lion's goal that an expression gives in a rule what it gives in plain code, and the user decided on 2026-11-20 to keep `set!` out of code whose order the engine picks.

**Decision.** While a rule, query, or find is written or run, `set!` fails when the binding it would change was made before that began: `set! cannot change "calls" while a rule, query, or find runs: …`. A binding the evaluation made for itself, such as a counter a helper defines, it changes as it would anywhere. Each scope records when it was made, and the asker of a rule, query, or find when it began.

**Consequences.** A program that counted calls from a rule fails until it counts with an aggregate or outside the rule. A helper that loops with a `set!` of its own counter still works in a rule. Host functions with effects still run where the engine chooses; the rule covers `set!`, which Lion can see.

**Alternatives considered.**

- Run a call with a set! once for each row the rule derives. The engine still chooses the order and how often a row is derived again, so the count would still not be one for each answer.
- Refuse every set! while a rule, query, or find runs. A helper's own counter changes nothing outside the call, and plain code gives the same.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `set-in-rule-bodies`: `refused-for-outside-bindings`. "While a rule, query, or find is written or run, `set!` fails when the binding it would change was made before that began"
- Holds when Lion is run: `set-outside-binding-in-rule-body` is `error`. "While a rule, query, or find is written or run, `set!` fails when the binding it would change was made before that began: `set! cannot change "calls" while a rule, query, or find runs: …`."
- Holds when Lion is run: `set-own-binding-in-rule-body` is `changed`. "A binding the evaluation made for itself, such as a counter a helper defines, it changes as it would anywhere."

<a id="match-fallback"></a>

## match-fallback

Now: `optional`.

- 2026-11-20 `match-fallback`: `optional` over `required`: "A match's last part is a case when it is a pair, and the fallback otherwise. A match with no fallback fails on a value no case fits, as Racket's `match` does" (`match-cases-checked.json`)

<a id="match-cases-checked"></a>

### A match may leave out its fallback, and a case no value can reach is found without running

Recorded 2026-11-20 in `history/notes/match-cases-checked.json`.

**Context.** A match took a value, one or more cases, and a fallback function, all required: "At least one pair and the fallback are required." The last part was the fallback whatever its shape, so `["match", x, [s1, f1], [s2, f2]]` called `s2` on `f2` for its fallback. A case that an earlier case covered, as `value/integer?` after `value/number?`, could never be reached, and nothing said so. The Clef run (`research/runs/clef/`) ranked checking a match's cases with schema inclusion first among its ideas, and the user decided on 2026-11-20 that a match may leave out its fallback.

**Decision.** A match's last part is a case when it is a pair, and the fallback otherwise. A match with no fallback fails on a value no case fits, as Racket's `match` does: `No case of the match fits 5, and it has no fallback: …`. Reading a program without running it warns of a case whose schema an earlier case's schema includes, as `schema/includes?` decides, where both schemas have one value wherever the match runs. The graph editor shows the warning, and `lion check` prints it. A schema includes itself.

**Consequences.** A fallback written as a call of two parts, such as `["func/partial", "double"]`, is read as a case: write it as a lambda. A match with no fallback is a match of cases alone, as in Racket. The analysis evaluates case schemas made only of the host's names and of data, never of a program's own names.

**Alternatives considered.**

- Keep the fallback required. A match whose cases cover every value it can get needs no fallback, and a last pair read as a call is a surprise.
- Fail when a match has a case no value can reach. A case that cannot be reached changes nothing a program gives, so it is a warning, as in OCaml and Rust, not a failure.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `match-fallback`: `optional`. "A match's last part is a case when it is a pair, and the fallback otherwise. A match with no fallback fails on a value no case fits, as Racket's `match` does"
- Holds when Lion is run: `match-without-fallback` is `error`. "A match with no fallback fails on a value no case fits, as Racket's `match` does: `No case of the match fits 5, and it has no fallback: …`."
- Stated, not checked by running Lion: `unreachable-match-case-warning` exists. "Reading a program without running it warns of a case whose schema an earlier case's schema includes, as `schema/includes?` decides, where both schemas have one value wherever the match runs. The graph editor shows the warning, and `lion check` prints it."
- Stated, not checked by running Lion: `lion-check` exists. "The graph editor shows the warning, and `lion check` prints it."
- Holds when Lion is run: `schema-includes-itself` is `true`. "A schema includes itself."

<a id="begin-waits-as-a-whole"></a>

## begin-waits-as-a-whole

Now: `whole-form-but-the-program`.

- 2026-11-20 `begin-waits-as-a-whole`: `whole-form-but-the-program` over `whole-form-everywhere`, `only-while-written`, `definitions-left-out`, `from-the-waiting-expression`: "A `begin` waits for an expression before its last as `cond` waits for a condition" (`begin-waits-as-a-whole.json`)

<a id="begin-waits-as-a-whole"></a>

### A begin waits as a whole for an expression before its last

Recorded 2026-11-20 in `history/notes/begin-waits-as-a-whole.json`.

**Context.** A `begin` in a rule body, a query, or a `find` gave its last expression's value and dropped an earlier one that waited for a logic variable, so that expression never ran. With `pair` defined as `["lambda", ["n"], ["begin", ["schema/assert", "n", "value/number?"], ["array/make", "n", "n"]]]`, the program `["find", ["pair", "?item"], ["in", "?item", ["array/make", 3, "three"]]]` gave `[[3,3],["three","three"]]`, while `["pair", "three"]` fails. A question before the last was dropped too, and with it the calls in its arguments and a `find`'s whole search. But a program is a `begin` as well, and its forms often name a value that waits, such as `["define", "half", ["number/divide", "?n", 2]]`, for a later query to read.

**Decision.** A `begin` waits for an expression before its last as `cond` waits for a condition: one that waits for a logic variable, or a question while a rule, a query, or a `find` is written, makes the whole form wait, and the form runs every expression once the variables are bound, leaving a question it does not need unasked, as plain code does. A program's own `begin`, and a `begin` among its forms, runs its forms one at a time instead, as Scheme splices a top-level `begin` into the program, so a definition there of a value that waits names it and the forms after it run.

**Consequences.** In every place an expression can stand, a `begin` now gives what plain code gives with the variables' values in place, and a function that checks its argument first checks it in a rule, a query, and a `find`. The expressions before the one that waited ran once when the rule was written, and run again for each answer, as a `cond`'s conditions do. A program's forms run as before. In plain code outside any rule, a question before the last is still given up without waiting, so a term built there leaves out the calls in such a question's arguments.

**Alternatives considered.**

- Wait as a whole everywhere, the program's own begin too. A program that names a value that waits, or a logic variable, as `["define", "again", "?x"]`, would wait at that definition and never run its later forms.
- Wait only while a rule, a query, or a find is written. Every place a rule holds would agree with plain code, but a term built in plain code, such as `["define", "pairs", ["pair", "?item"]]`, would leave the check out, and a later `find` that reads `pairs` would skip it, where a `cond` in its place waits.
- Leave out a definition's value, since its name keeps it. A rule's `begin` that defines a name nobody reads would never run the definition: `["begin", ["define", "t", ["number/divide", 1, "?x"]], 3]` would give 3 where plain code fails for 0. And the exception would be kept by the names of two forms.
- Wait only from the expression that waits on. The expressions before it would run once, when the rule is written, where plain code runs them for each answer, and each place the form can wait would need the rest of the form compiled on its own.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `begin-waits-as-a-whole`: `whole-form-but-the-program`. "A `begin` waits for an expression before its last as `cond` waits for a condition"
- Holds when Lion is run: `program-begin-after-a-definition-that-waits` is `runs-on`. "A program's own `begin`, and a `begin` among its forms, runs its forms one at a time instead, as Scheme splices a top-level `begin` into the program"

<a id="capability-yardstick"></a>

## capability-yardstick

Now: `agent-corpus-and-external-suites`.

- 2026-11-21 `capability-yardstick`: `agent-corpus-and-external-suites` over `reference-programs-only`, `external-suites-only`: "Capability is measured two ways: by a corpus of tasks that agents solve by writing Lion" (`improvement-judged-by-capability.json`)

<a id="improvement-judged-by-capability"></a>

### A change to Lion is judged by its constraints first, then by what Lion can do after it, then by what that costs per capability

Recorded 2026-11-21 in `history/notes/improvement-judged-by-capability.json`.

**Context.** `packages/metrics` counts what a change costs: code lines, paths through functions, special forms, library functions, messages, the grid's exceptions, speed, and growth. Nothing counts what a change buys. Between 0.6.0 on 2026-11-12 and 0.15.0 on 2026-11-20, core went from 6,035 code lines to 22,392 and from 95 messages to 250, while the guidelines ask for those numbers to go down, and nothing could say whether the solver, the proofs, and the other features were worth it. A loop in which agents propose, build, and judge changes to Lion needs a measure of what Lion can do, and needs its limits settled before it optimizes anything.

**Decision.** Versions of Lion are compared in a fixed order, never by a weighted sum: first the constraints, since a version that breaks one has no score; then capability; then cost per capability; then the rate at which capability grows. Capability is measured two ways: by a corpus of tasks that agents solve by writing Lion, with a held-out part kept outside the repository that only the grader reads, and by external suites: R7RS-small conformance, logic-programming benchmarks, and verification benchmarks. Complexity is judged per capability: what a programmer must know, the grid's exceptions, the vocabulary, and the messages, and the code lines per passed task may not rise, while the code may grow when capability grows. A workload whose growth or kept memory rises past its recorded value is refused, and a constant-factor slowdown beyond the noise is reported and counts against the change. Each experiment declares a dollar cap, and a direction that runs over it is set aside.

**Consequences.** The measures are built in the order of `research/runs/self-improvement/plan.md`. Until the corpus exists, complexity per capability cannot be computed, so `bun run measure` reports totals as before. The record now counts the rules in force that no probe checks, the first figure of the ledger of constraints: `bun run history check` prints it with what the model holds.

**Alternatives considered.**

- An absolute ratchet: code lines and paths may never grow. A capability as large as the solver cannot pay for itself in removed lines, so the ratchet would refuse the features Lion is for.
- Constrain only the semantic numbers. Code that grows with no capability to show for it would go unseen.
- Reference programs only, with no agent. They show what Lion can express, not how well an agent writes it, and agents write most Lion programs.
- External suites only. They test what other languages do, not the tasks Lion is for, such as proofs about its own rules.
- Held-out tasks committed, with agents told not to read them. An agent improving Lion in the repository can read any file in it.
- Refuse any benchmark slower than its best. Times move by a few percent between runs, so a hard limit would refuse changes on noise.
- A daily cap, or no cap and a report. A daily cap queues cheap experiments behind expensive ones, and a report comes after the money is spent.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `improvement-order`: `constraints-capability-cost-rate`. "Versions of Lion are compared in a fixed order, never by a weighted sum"
- Stated, not checked by running Lion: rule `constraints-before-scores` holds. "a version that breaks one has no score"
- Stated, not checked by running Lion: decided `capability-yardstick`: `agent-corpus-and-external-suites`. "Capability is measured two ways: by a corpus of tasks that agents solve by writing Lion"
- Stated, not checked by running Lion: decided `held-out-tasks`: `outside-repository`. "with a held-out part kept outside the repository that only the grader reads"
- Stated, not checked by running Lion: decided `complexity-measure`: `per-capability`. "Complexity is judged per capability"
- Stated, not checked by running Lion: rule `cost-per-capability-never-rises` holds. "what a programmer must know, the grid's exceptions, the vocabulary, and the messages, and the code lines per passed task may not rise"
- Stated, not checked by running Lion: decided `speed-constraint`: `growth-hard-constant-soft`. "A workload whose growth or kept memory rises past its recorded value is refused, and a constant-factor slowdown beyond the noise is reported and counts against the change."
- Stated, not checked by running Lion: decided `experiment-budget`: `per-experiment-cap`. "Each experiment declares a dollar cap, and a direction that runs over it is set aside."

<a id="check-selection"></a>

## check-selection

Now: `picked-checks-full-before-merge`.

- 2026-11-21 `check-selection`: `picked-checks-full-before-merge` over `advisory-only`, `full-every-commit`: "the picking counts as no weaker only while every listed mutation that the full suite catches is caught by the checks picked for it, and the full suite runs before anything is merged" (`improvement-loop-on-branches.json`)

<a id="improvement-loop-on-branches"></a>

### Agents improve Lion on branches, run the checks a change can reach, and never change what scores them

Recorded 2026-11-21 in `history/notes/improvement-loop-on-branches.json`.

**Context.** On 2026-11-20 one item of work took about an hour, most of it spent in checks: the commit hook runs every package's tests, `bun run history check` takes about a minute, and a full `bun run mutate` takes most of an hour. A loop in which agents propose, build, and judge changes to Lion turns only as fast as its checks, and the obvious way to speed it up, running fewer checks, is also the obvious way to weaken it. An optimizer also finds the cheapest way to raise a score, and the cheapest way is often to change the instrument: a grader, a list of known exceptions, or a mutation.

**Decision.** Agents in the loop build, measure, record, and commit on branches. A person merges, releases, and approves every decision that overturns a documented rule. During an experiment the loop runs only the checks a change can reach, picked by a Lion model of which tests, mutations, probes, and documented examples each file reaches; the picking counts as no weaker only while every listed mutation that the full suite catches is caught by the checks picked for it, and the full suite runs before anything is merged. An experiment never changes the instruments that score it: the metrics package, the corpus and its graders, the grid's `KNOWN`, `known.json` and `accepted.json`, the mutations, and the probes. Changing one is an experiment of its own, with a decision, and starts a new score.

**Consequences.** Nothing an agent does in the loop reaches `main` until a person merges it, so a mistake costs a branch. The impact model and the property that checks its picking come before the loop runs (phase 1A of `research/runs/self-improvement/plan.md`). Skill eval's requirement that the eval's own lines are unchanged becomes one case of the rule for every instrument.

**Alternatives considered.**

- Let agents merge into `main` when every check passes. The checks cover what the project knew to check, and a person sees what an agent missed before it becomes the base of every later change.
- Let agents merge, release, and reverse decisions, and review afterwards. A release is public and a reversed decision changes what Lion promises, and neither can be taken back quietly.
- Use the picked checks only as advice, and run the full suite on every commit. The hour the full suite takes is what holds the loop back, and the mutation property already shows the picked checks catch what the full suite catches.
- Let an experiment tune its grader with its change. A score from an instrument the change tuned says how well the change fits the instrument, not how good Lion became.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `improvement-autonomy`: `branches-only`. "Agents in the loop build, measure, record, and commit on branches."
- Stated, not checked by running Lion: rule `people-merge-and-release` holds. "A person merges, releases, and approves every decision that overturns a documented rule."
- Stated, not checked by running Lion: decided `check-selection`: `picked-checks-full-before-merge`. "the picking counts as no weaker only while every listed mutation that the full suite catches is caught by the checks picked for it, and the full suite runs before anything is merged"
- Stated, not checked by running Lion: rule `picked-checks-catch-what-full-catches` holds. "every listed mutation that the full suite catches is caught by the checks picked for it"
- Stated, not checked by running Lion: decided `improvement-instruments`: `frozen-during-experiment`. "An experiment never changes the instruments that score it"
- Stated, not checked by running Lion: rule `experiments-leave-instruments-alone` holds. "An experiment never changes the instruments that score it: the metrics package, the corpus and its graders, the grid's `KNOWN`, `known.json` and `accepted.json`, the mutations, and the probes."

<a id="complexity-measure"></a>

## complexity-measure

Now: `per-capability`.

- 2026-11-21 `complexity-measure`: `per-capability` over `absolute-ratchet`, `semantic-only`: "Complexity is judged per capability" (`improvement-judged-by-capability.json`)

<a id="experiment-budget"></a>

## experiment-budget

Now: `per-experiment-cap`.

- 2026-11-21 `experiment-budget`: `per-experiment-cap` over `daily-cap`, `no-cap`: "Each experiment declares a dollar cap, and a direction that runs over it is set aside." (`improvement-judged-by-capability.json`)

<a id="held-out-tasks"></a>

## held-out-tasks

Now: `outside-repository`.

- 2026-11-21 `held-out-tasks`: `outside-repository` over `in-repository-isolated`, `no-held-out`: "with a held-out part kept outside the repository that only the grader reads" (`improvement-judged-by-capability.json`)

<a id="improvement-autonomy"></a>

## improvement-autonomy

Now: `branches-only`.

- 2026-11-21 `improvement-autonomy`: `branches-only` over `merge-when-checks-pass`, `fully-autonomous`: "Agents in the loop build, measure, record, and commit on branches." (`improvement-loop-on-branches.json`)

<a id="improvement-instruments"></a>

## improvement-instruments

Now: `frozen-during-experiment`.

- 2026-11-21 `improvement-instruments`: `frozen-during-experiment` over `tuned-with-the-change`: "An experiment never changes the instruments that score it" (`improvement-loop-on-branches.json`)

<a id="improvement-order"></a>

## improvement-order

Now: `constraints-capability-cost-rate`.

- 2026-11-21 `improvement-order`: `constraints-capability-cost-rate` over `weighted-sum`: "Versions of Lion are compared in a fixed order, never by a weighted sum" (`improvement-judged-by-capability.json`)

<a id="scheme-fidelity"></a>

## scheme-fidelity

Now: `departures-decided-and-probed`.

- 2026-11-21 `scheme-fidelity`: `departures-decided-and-probed` over `where-unclear`, `separate-departures-list`, `racket-first`: "Lion's departures from Scheme and Racket are the cases that the rule `scheme-racket-semantics` names as exceptions, each in a decision record that says why." (`scheme-departures-listed.json`)

<a id="scheme-departures-listed"></a>

### Lion's departures from Scheme and Racket are the exceptions a decision names, and any other difference from Scheme is a finding

Recorded 2026-11-21 in `history/notes/scheme-departures-listed.json`.

**Context.** AGENTS.md says Lion's semantics are approximately those of Scheme and Racket, plus the logic layer, and the decision `scheme-where-unclear` says Lion follows them where a base form is unclear. Nothing said how far "approximately" goes, so a difference that was decided could not be told from one that was an accident. The project record showed the gap: its reading of the rule predicts that an unbound string is an error, as an unbound variable is in Scheme, while in Lion an unbound string evaluates to itself, as the decision `unbound-string-semantics` chose. Both findings waited in `known.json` with the note "Settle with a decision that lists Lion's departures from Scheme as exceptions."

**Decision.** Lion's departures from Scheme and Racket are the cases that the rule `scheme-racket-semantics` names as exceptions, each in a decision record that says why. An unbound string is the first: it evaluates to itself, because a string is data unless a scope declares it, so the text of a JSON program reads as itself. The cases Scheme settles become probes of behaviors the rule predicts, drawn from R7RS-small, so a probe whose answer differs from Scheme's, in a case no decision excepts, is a finding that fails `bun run history check`.

**Consequences.** The two findings on unbound strings leave `known.json`. The list of departures is the rule's exceptions in the record, checked against the probes like every other rule's, so no second list stands beside it. Until the R7RS-small cases are written, the rule is checked only on the cases earlier commits predicted, such as `and` stopping at the first false argument and `number/add` summing more than two numbers.

**Alternatives considered.**

- Follow Scheme only where a form is unclear, as before. A departure that no decision names could not be told from an accident, and nothing checked the cases Scheme settles.
- Keep a separate list of departures beside the grid's `KNOWN`. The record already holds a rule's exceptions and checks every rule against what Lion does, so a second list would say the same thing in two places.
- Follow Racket first where Scheme and Racket differ. Lion already follows Racket where a decision names it, as its contracts, `match`, and records do, and a suite that preferred Racket everywhere would make Scheme's simpler answer the exception.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `scheme-fidelity`: `departures-decided-and-probed`. "Lion's departures from Scheme and Racket are the cases that the rule `scheme-racket-semantics` names as exceptions, each in a decision record that says why."
- Holds when Lion is run: rule `scheme-racket-semantics` holds. "An unbound string is the first: it evaluates to itself, because a string is data unless a scope declares it, so the text of a JSON program reads as itself."
- Holds when Lion is run: `unbound-string` is `itself`. "An unbound string is the first: it evaluates to itself"
- Stated, not checked by running Lion: rule `scheme-departures-are-decided` holds. "a probe whose answer differs from Scheme's, in a case no decision excepts, is a finding that fails `bun run history check`"

<a id="speed-constraint"></a>

## speed-constraint

Now: `growth-hard-constant-soft`.

- 2026-11-21 `speed-constraint`: `growth-hard-constant-soft` over `both-hard`, `report-only`: "A workload whose growth or kept memory rises past its recorded value is refused, and a constant-factor slowdown beyond the noise is reported and counts against the change." (`improvement-judged-by-capability.json`)

<a id="exact-numbers"></a>

## exact-numbers

Now: `exact-rationals`.

- 2026-11-21 `exact-numbers`: `exact-rationals` over `binary64-doubles`, `scheme-numeric-tower`, `decimal-floating-point`, `solver-refuses-rounding`, `floating-point-theory`: "Every Lion number is exact: an integer of any size or a fraction, as Scheme's exact numbers are." (`exact-numbers.json`)

<a id="catch-handler-argument"></a>

## catch-handler-argument

Now: `failure-record`.

- 2026-11-21 `catch-handler-argument`: `failure-record` over `raised-object`: "`func/catch` gives its handler a record of the failure, with what was raised under `value`, so one handler reads every failure the same way" (`r7rs-departures-decided.json`)

<a id="cond-case-shape"></a>

## cond-case-shape

Now: `one-result`.

- 2026-11-21 `cond-case-shape`: `one-result` over `sequence`: "A `cond` case is a condition and one result, written with `begin` when it is a sequence, so every case stays a pair." (`r7rs-departures-decided.json`)

<a id="continuation-shots"></a>

## continuation-shots

Now: `one-shot`.

- 2026-11-21 `continuation-shots`: `one-shot` over `multi-shot`: "A continuation resumes once, since the delimited part runs in a fiber of its own, where Scheme's can resume again." (`r7rs-departures-decided.json`)

<a id="map-arguments"></a>

## map-arguments

Now: `one-list`.

- 2026-11-21 `map-arguments`: `one-list` over `several-lists`: "`array/map` takes one list and the function, data first, and a function that pairs up lists, `array/zip`, serves where Scheme's `map` takes several." (`r7rs-departures-decided.json`)

<a id="record-mutability"></a>

## record-mutability

Now: `immutable`.

- 2026-11-21 `record-mutability`: `immutable` over `mutable-records`: "A record is a JSON value that never changes: `object/set` gives a new one, as Racket's immutable `hash-set` does" (`r7rs-departures-decided.json`)

<a id="reentrant-force"></a>

## reentrant-force

Now: `fails`.

- 2026-11-21 `reentrant-force`: `fails` over `first-value`: "Forcing a promise while it is being forced fails, as Racket's `force` does, where R7RS gives the first value computed." (`r7rs-departures-decided.json`)

<a id="string-positions"></a>

## string-positions

Now: `utf16-code-units`.

- 2026-11-21 `string-positions`: `utf16-code-units` over `characters`: "A string's positions and length count UTF-16 code units, as JavaScript's do, for every string function alike, until a decision moves them all to characters together." (`r7rs-departures-decided.json`)

<a id="empty-and-or"></a>

## empty-and-or

Now: `true-and-false`.

- 2026-11-21 `empty-and-or`: `true-and-false` over `not-well-formed`: "`and` of no goals holds and `or` of no goals does not, in plain code and as goals in a rule, a query, or a `find`." (`scheme-identities-and-zip.json`)

<a id="improvement-judge"></a>

## improvement-judge

Now: `published-cli`.

- 2026-11-21 `improvement-judge`: `published-cli` over `working-tree`: "The record is judged by the published Lion CLI that `LION_CLI` names" (`improvement-record.json`)

<a id="improvement-record"></a>

### Every experiment on Lion is recorded in `improvement/`, a lion-reasoning record judged by the published Lion

Recorded 2026-11-21 in `history/notes/improvement-record.json`.

**Context.** The decision records `improvement-judged-by-capability` and `improvement-loop-on-branches` say how a change to Lion is judged and who may do what, but nothing kept the experiments themselves: what each was expected to do, what the measuring tools showed before and after it, and whether it paid off. The project already has three Lion models. The project record in `history/` checks decisions against Lion at HEAD, by commit. The research model in `research/` weighs ideas from sources. The lion-reasoning skill keeps an experiment loop: scores, the directions tried to improve them, beliefs that predict what an experiment does, and the rule that a version improves a score only when its worst run beats the best any earlier version was sure to give.

**Decision.** Experiments on Lion are recorded in `improvement/`, a lion-reasoning task folder committed with the repository. Its frame declares the scores the plan measures, each requiring Lion's constraints, the directions to try, the problems they address, and the user's decisions as what the user told. `bun run loop observe` runs every measuring tool through the skill's `see.mjs` and records each line the scoreboard prints, word for word, so no figure in the record is typed in. The record is judged by the published Lion CLI that `LION_CLI` names, `bunx @lionlang/cli@0.14.0` unless it is set, never by the Lion the loop is changing.

**Consequences.** An experiment's verdict comes from the record, not from its author's report, and a change to Lion cannot change how its own experiments are judged. A direction that needs the user's answer, such as running only the picked tests in the commit hook, waits until they give it. The record's versions are the hashes of the project's files, so two worktrees that observe at once keep versions of their own; the record is kept on the integration branch, and an experiment on another branch is observed there before it merges. The skill's versions now leave out a task folder's own files wherever the folder is, as they always left out `.lion/`, so recording notes in `improvement/` never makes a new version and a belief can be judged in the version it was recorded in.

**Alternatives considered.**

- Keep experiments in the project record in `history/`. The record is about commits and what each said, and has no scores, directions, patience, or the rule that one lucky run never becomes the best, which the skill already checks.
- Keep experiments in the research model in `research/`. It weighs ideas from what sources say; an experiment is what the measuring tools showed on one version of the files.
- Judge the record with the Lion in the working tree. An experiment that changed Lion would change the judge of its own experiment.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `improvement-record`: `lion-reasoning-folder`. "Experiments on Lion are recorded in `improvement/`, a lion-reasoning task folder committed with the repository."
- Stated, not checked by running Lion: decided `improvement-judge`: `published-cli`. "The record is judged by the published Lion CLI that `LION_CLI` names"
- Holds when Lion is run: `loop-command` exists. "`bun run loop observe` runs every measuring tool through the skill's `see.mjs` and records each line the scoreboard prints, word for word"
- Holds when Lion is run: `improvement-record` exists. "Experiments on Lion are recorded in `improvement/`"
- Holds when Lion is run: rule `loop-figures-observed` holds. "so no figure in the record is typed in"
- Stated, not checked by running Lion: `reasoning-task-folder-in-versions` is `left-out`. "The skill's versions now leave out a task folder's own files wherever the folder is, as they always left out `.lion/`"

<a id="improvement-record"></a>

## improvement-record

Now: `lion-reasoning-folder`.

- 2026-11-21 `improvement-record`: `lion-reasoning-folder` over `project-record`, `research-model`: "Experiments on Lion are recorded in `improvement/`, a lion-reasoning task folder committed with the repository." (`improvement-record.json`)

<a id="commit-hook-tests"></a>

## commit-hook-tests

Now: `picked-on-all-branches`.

- 2026-11-21 `commit-hook-tests`: `picked-on-agent-branches` over `every-test-every-commit`, `picked-on-every-branch`: "On a branch whose name starts with `claude/`, the branch of an agent's worktree, the commit hook builds the workspace and runs `bun run affected --run`" (`hook-runs-picked-tests.json`)
- 2026-12-01 `commit-hook-tests`: `picked-on-all-branches` over `picked-on-agent-branches`, `every-test-every-commit`, was `picked-on-agent-branches`: "switch `.husky/pre-commit` to run `extract --changed --check`, staged handwritten `ultracite`, `typecheck`, `policy`, and `bun run affected --run` on all branches (with `LION_FULL_TESTS=1` fallback to the full suite)" (`fast-verified-pipeline.json`)

<a id="fast-verified-pipeline"></a>

### Fast verified pipeline: drop lint on generated TS, reify plans in Lion, tier specs honestly, and close verification gaps

Recorded 2026-12-01 in `history/notes/fast-verified-pipeline.json`.

**Context.** With 98.3% of `@lionlang/core` (132/142 non-test files, 60,290 LOC) and `packages/metrics/src/lion-compiler.ts` (149 KB) generated from `specs/*.lion.json`, Biome/Ultracite still scanned all generated TS files, `extract-ts.ts` spawned `bunx biome check --write` 133 times sequentially (and `extract-ts.test.ts` ran `runAllExtractions` and `verifyBootstrapFixedPoint` 3x each inside `it.effect.prop` for 1,197 Biome subprocesses), `.husky/pre-commit` ran the full sequential test suite on every non-`claude/*` branch and formatted the whole repo, `.husky/commit-msg` still checked deleted `packages/site-runtime/content/*.html`, and CI omitted `extract --check`, `extract --bootstrap`, `oracle`, `capability`, and `variants`. Simultaneously, an audit of all 133 specs found 2,208/2,585 functions (85.4%) marked `runtimeOnly: true` and 60/244 theorems as placeholder arithmetic tautologies (`n >= 0 => n + 1 >= 1`) referencing no local function, while only 3 extracted functions had differential tests against Lion evaluation.

**Decision.** Reify multi-step session plans as executable Lion decision notes (`history/notes/<topic>.json`) checked by `bun run history plan <topic>` (`packages/history/src/plan.ts` + `plan-rules.json`) and documented in `AGENTS.md` and `guidelines/recording-changes.md`. Exclude generated TS (`packages/core/src/**` except the 10 handwritten boundary files and tests, plus `packages/metrics/src/lion-compiler.ts`) from `biome.jsonc` and remove per-file `spawnSync` Biome formatting from `extract-ts.ts` so the self-hosted compiler emits deterministic TS in-process. Add incremental extraction (`--changed` and `--spec <path>`), fix `extract-ts.test.ts` to run whole-repo drift and bootstrap checks once instead of inside `it.effect.prop`, teach `packages/metrics/src/affected.ts` to map `specs/*.lion.json` changes to their generated targets, gate pre-commit `docs --check` on staged doc/runtime files, update `.husky/commit-msg` to check `docs-model/`, switch `.husky/pre-commit` to run `extract --changed --check`, staged handwritten `ultracite`, `typecheck`, `policy`, and `bun run affected --run` on all branches (with `LION_FULL_TESTS=1` fallback to the full suite), and add `extract --check`, `extract --bootstrap`, `oracle`, `capability`, and `variants` to `.github/workflows/ci.yml`. Tier every spec explicitly as `verified-kernel` or `compiled-module`, delete all 60 placeholder tautologies, enforce zero vacuous theorems and a monotonic verified-function/universal-theorem coverage ratchet in `policy/repo-invariants.json`, upgrade `specs/lion-compiler.lion.json` with universal theorems, and add a property-based differential test harness (`packages/metrics/src/tests/kernel-differential.test.ts`) cross-checking pure extracted kernel functions against Lion evaluation.

**Consequences.** Extraction drops from 133 sequential Biome subprocesses (~12s) to in-process deterministic emission, `extract-ts.test.ts` eliminates 1,197 redundant Biome spawns, pre-commit runs incrementally on all branches, CI becomes the authoritative gate for extraction, bootstrap fixed-point, oracle soundness, capability, and lint variants, vacuous spec theorems become a policy error, and every future plan is checked directly by Lion before becoming the decision record and changelog.

**Alternatives considered.**

- Keep Biome running on all generated TS files and keep placeholder arithmetic tautologies in compiled-module specs. Linting compiler output wastes subprocess and hook time while hiding real verification coverage behind vacuous theorems that prove nothing about the module's functions.
- Delete TypeScript property tests because 98.3% of core TS is generated from Lion specs. 85.4% of spec functions are `runtimeOnly` and unproved, and even verified kernels require differential and end-to-end tests to guard compiler soundness, JS/Effect host semantics, and TCB integrity.
- Track session plans in separate ad-hoc markdown files outside `history/`. Reifying plans directly as `history/notes/<topic>.json` + `history/research/probes.json` reuses Lion's existing decision/claim model so Lion proves completion and generates `DECISIONS.md` and `CHANGELOG.md` from the exact same file.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `plans-as-executable-lion-records`: `reify-plans-in-history-notes-with-probes`. "Reify multi-step session plans as executable Lion decision notes (`history/notes/<topic>.json`) checked by `bun run history plan <topic>` (`packages/history/src/plan.ts` + `plan-rules.json`) and documented in `AGENTS.md` and `guidelines/recording-changes.md`."
- Stated, not checked by running Lion: decided `commit-hook-tests`: `picked-on-all-branches`. "switch `.husky/pre-commit` to run `extract --changed --check`, staged handwritten `ultracite`, `typecheck`, `policy`, and `bun run affected --run` on all branches (with `LION_FULL_TESTS=1` fallback to the full suite)"
- Stated, not checked by running Lion: decided `honest-spec-verification-tiers`: `explicit-tiers-with-policy-ratchet`. "Tier every spec explicitly as `verified-kernel` or `compiled-module`, delete all 60 placeholder tautologies, enforce zero vacuous theorems and a monotonic verified-function/universal-theorem coverage ratchet in `policy/repo-invariants.json`"
- Holds when Lion is run: rule `plans-evaluated-in-lion` holds. "Reify multi-step session plans as executable Lion decision notes (`history/notes/<topic>.json`) checked by `bun run history plan <topic>` (`packages/history/src/plan.ts` + `plan-rules.json`) and documented in `AGENTS.md` and `guidelines/recording-changes.md`."
- Holds when Lion is run: rule `generated-ts-not-linted-by-biome` holds. "Exclude generated TS (`packages/core/src/**` except the 10 handwritten boundary files and tests, plus `packages/metrics/src/lion-compiler.ts`) from `biome.jsonc` and remove per-file `spawnSync` Biome formatting from `extract-ts.ts` so the self-hosted compiler emits deterministic TS in-process."
- Holds when Lion is run: rule `tiered-verified-gates` holds. "Add incremental extraction (`--changed` and `--spec <path>`), fix `extract-ts.test.ts` to run whole-repo drift and bootstrap checks once instead of inside `it.effect.prop`, teach `packages/metrics/src/affected.ts` to map `specs/*.lion.json` changes to their generated targets, gate pre-commit `docs --check` on staged doc/runtime files, update `.husky/commit-msg` to check `docs-model/`, switch `.husky/pre-commit` to run `extract --changed --check`, staged handwritten `ultracite`, `typecheck`, `policy`, and `bun run affected --run` on all branches (with `LION_FULL_TESTS=1` fallback to the full suite), and add `extract --check`, `extract --bootstrap`, `oracle`, `capability`, and `variants` to `.github/workflows/ci.yml`."
- Holds when Lion is run: rule `honest-verified-specs` holds. "Tier every spec explicitly as `verified-kernel` or `compiled-module`, delete all 60 placeholder tautologies, enforce zero vacuous theorems and a monotonic verified-function/universal-theorem coverage ratchet in `policy/repo-invariants.json`, upgrade `specs/lion-compiler.lion.json` with universal theorems, and add a property-based differential test harness (`packages/metrics/src/tests/kernel-differential.test.ts`) cross-checking pure extracted kernel functions against Lion evaluation."

<a id="hook-runs-picked-tests"></a>

### A commit on an agent's branch runs the tests the change can reach, and every other commit runs them all

Recorded 2026-11-21 in `history/notes/hook-runs-picked-tests.json`.

**Context.** Every commit ran every package's tests, about two minutes on 2026-11-21, and an experiment of the improvement loop is a commit, so each one paid for tests its change could not reach. `bun run affected` picks the test files and checks a change can reach from a map of what each test reached, and its check found picking sound for all 599 listed mutations: the tests it picks catch each one. The user decided that picked checks are not weaker on that condition, as long as the full suite runs before a merge, and then, asked whether the commit hook may run only the picked tests on loop branches, answered "Yes".

**Decision.** On a branch whose name starts with `claude/`, the branch of an agent's worktree, the commit hook builds the workspace and runs `bun run affected --run`: the test files and checks the change since HEAD can reach. Every other commit, a commit where there is no reach map, and a commit made with `LION_FULL_TESTS=1` runs every test with `bun run test`, as before. The full suite runs before a merge, and CI runs it on every pull request and every push to `main`.

**Consequences.** A commit on an agent's branch that changes only the docs, the research, or the record runs a few tests instead of all of them; one that changes `@lionlang/core` still runs nearly all, since the evaluator runs under every package's tests. A commit whose picked tests fail is still refused. The map is of the commit it was made at, so a file no test reached runs every test of its package, or, at the root, every test, and `bun run affected --check` says whether picking is still sound before a merge. Every worktree runs the hook of the main checkout, since `core.hooksPath` names the main checkout's `.husky/_`, so the change reaches an agent's commits once the main checkout holds it; until then they run every test.

**Alternatives considered.**

- Run every test on every commit. It runs, for each experiment, the tests its change cannot reach, and the improvement loop's rate is its experiments per hour.
- Run the picked tests on every branch, the user's own included. The user's answer was about the loop's branches, and a person's branch has no record whose check would notice a test the picking skipped.

**What it asserts, checked.**

- Replaced by a later word: decided `commit-hook-tests`: `picked-on-agent-branches`. "On a branch whose name starts with `claude/`, the branch of an agent's worktree, the commit hook builds the workspace and runs `bun run affected --run`"
- Holds when Lion is run: rule `quality-gates` holds. "Every other commit, a commit where there is no reach map, and a commit made with `LION_FULL_TESTS=1` runs every test with `bun run test`, as before."
- Holds when Lion is run: `pre-commit-hook-agent-branch` is `picked-tests`. "the commit hook builds the workspace and runs `bun run affected --run`: the test files and checks the change since HEAD can reach"

<a id="loop-meta-score"></a>

## loop-meta-score

Now: `predictions-resolved-per-hour`.

- 2026-11-21 `loop-meta-score`: `predictions-resolved-per-hour` over `capability-per-hour-only`, `observations-per-hour`: "The improvement loop measures itself by the predictions it resolves per hour of checks" (`loop-information-rate.json`)

<a id="loop-information-rate"></a>

### The improvement loop measures itself by the predictions it resolves per hour of checks, and its scoreboard runs the cheapest tools first

Recorded 2026-11-21 in `history/notes/loop-information-rate.json`.

**Context.** The plan measures the rate of improvement as capability gained per hour, which says nothing until capability moves, and moves rarely. The user shared Charlie O'Neill's point that information gained per unit of time is the name of the game, the lesson of the people who ran the most small, statistically trustworthy experiments, and left it to this session whether the loop should be measured that way. The record already says which predictions the evidence bore out and which it contradicted, and the scoreboard printed how long each tool took.

**Decision.** The improvement loop measures itself by the predictions it resolves per hour of checks: the predictions of its beliefs that the evidence bore out or contradicted, over the seconds every tool of every observation took, as the record's own observations of the scoreboard's lines give them. A contradicted prediction counts as much as one borne out. The scoreboard runs its tools cheapest first, and with `--fail-fast` stops at the first requirement that is not met, since a version that breaks a constraint has no score for the rest to change.

**Consequences.** The first figure, after one experiment, is 4 predictions in 1,331 seconds of checks, 10.8 an hour: most of the time went to an observation that predicted nothing and to beliefs that were recorded where no run could judge them. Choosing the next experiment and the order of checks by this rate comes after the rate has enough experiments behind it to mean something.

**Alternatives considered.**

- Measure the loop only by capability gained per hour. Capability moves rarely, so the measure says nothing about most hours of work, and the plan's R stays for the longer view.
- Count every observation as information. A check whose outcome was certain teaches nothing; a prediction the evidence could have contradicted does.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `loop-meta-score`: `predictions-resolved-per-hour`. "The improvement loop measures itself by the predictions it resolves per hour of checks"
- Stated, not checked by running Lion: `loop-fail-fast` exists. "The scoreboard runs its tools cheapest first, and with `--fail-fast` stops at the first requirement that is not met"

<a id="empty-list-head"></a>

## empty-list-head

Now: `fails`.

- 2026-11-21 `empty-list-head`: `fails` over `null`: "`array/head` and `array/tail` take a list with an item in it, and an empty list fails" (`empty-list-head-and-apply.json`)

<a id="empty-list-head-and-apply"></a>

### array/head and array/tail fail on an empty list, and func/apply spreads its last argument, as Scheme's car, cdr, and apply do

Recorded 2026-11-21 in `history/notes/empty-list-head-and-apply.json`.

**Context.** The probes of the cases R7RS-small settles found that `array/head` of an empty list gave null and `array/tail` gave [], where taking the car or the cdr of the empty list is an error in Scheme and Racket signals it, and that `func/apply` passed its arguments as they were given, as JavaScript's `call` does, where Scheme's `apply`, and JavaScript's own `Function.prototype.apply`, spread the last argument, a list. On 2026-11-21 the user chose to fix both. A null for the head of an empty list cannot be told from the head of a list that starts with null, and `object/get` already fails for a key a record does not have, unless it is given a value for that.

**Decision.** `array/head` and `array/tail` take a list with an item in it, and an empty list fails with `"array/head" takes a list that is not empty as argument 1 but got [].`, in plain code, in a call that waits, and in the solver's step, which runs them on the lists a schema stands for. `func/apply` calls its function with `this`, the arguments given, and then the items of its last argument, which must be a list: `["func/apply", f, null, 1, ["array/make", 2, 3]]` calls `f` with 1, 2, and 3.

**Consequences.** Both are breaking changes. A program that took the head or the tail of an empty list now fails where it got null or []; one that asks for the length first, or uses `array/slice`, is unchanged. A program that passed `func/apply` its arguments one by one now writes them as a list. The page writer of the project record, `history/outputs.json`, took the head of lists that can be empty in three places, a find of the next draft release among them; its helper `one` now gives null for an empty list, and those places use it. The research skill taught `["array/head", ["find", ...]]` for a figure the model may lack, which its pages write as `nothing`; the user chose on 2026-11-21 to keep `array/head` failing and give the skill `words/first`, the first item of a list or null, written in plain Lion so that it works on every published CLI. Its SKILL.md, its eval's reference page, and the pages of seven research runs use it. No other program in the repository did either. The three cases leave `known.json`.

**Alternatives considered.**

- Keep null and [] for an empty list. A null head cannot be told from a list's first item that is null, and Lion already fails rather than give null for a key a record does not have.
- Keep func/apply as JavaScript's call, and add an apply of Scheme's beside it. Two functions would differ only in whether the last argument is spread, and the one named apply would be the one that does not, unlike Scheme's apply and JavaScript's apply alike.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `empty-list-head`: `fails`. "`array/head` and `array/tail` take a list with an item in it, and an empty list fails"
- Stated, not checked by running Lion: decided `func-apply-arguments`: `spread-last-list`. "`func/apply` calls its function with `this`, the arguments given, and then the items of its last argument, which must be a list"
- Holds when Lion is run: rule `values-are-json` holds. "`array/head` and `array/tail` take a list with an item in it, and an empty list fails with `"array/head" takes a list that is not empty as argument 1 but got [].`, in plain code, in a call that waits, and in the solver's step"
- Holds when Lion is run: `array-head-empty-list` is `error`. "an empty list fails with `"array/head" takes a list that is not empty as argument 1 but got [].`"
- Holds when Lion is run: `r7rs-6.4-car-of-empty-list` is `error`. "an empty list fails with `"array/head" takes a list that is not empty as argument 1 but got [].`"
- Holds when Lion is run: `r7rs-6.4-cdr-of-empty-list` is `error`. "`array/head` and `array/tail` take a list with an item in it, and an empty list fails"
- Holds when Lion is run: `array-tail-empty-list` is `error`. "`array/head` and `array/tail` take a list with an item in it, and an empty list fails"
- Holds when Lion is run: `r7rs-6.10-apply-spreads-last-argument` is `spread`. "`["func/apply", f, null, 1, ["array/make", 2, 3]]` calls `f` with 1, 2, and 3"
- Holds when Lion is run: `words/first` exists. "give the skill `words/first`, the first item of a list or null, written in plain Lion so that it works on every published CLI"

<a id="func-apply-arguments"></a>

## func-apply-arguments

Now: `spread-last-list`.

- 2026-11-21 `func-apply-arguments`: `spread-last-list` over `pass-as-given`: "`func/apply` calls its function with `this`, the arguments given, and then the items of its last argument, which must be a list" (`empty-list-head-and-apply.json`)

<a id="lambda-rest-parameter"></a>

## lambda-rest-parameter

Now: `one-name-for-all`.

- 2026-11-21 `lambda-rest-parameter`: `one-name-for-all` over `dotted-list`, `fixed-only`: "A lambda written with one name in place of its list of parameters, `["lambda", "args", body]`, takes any number of arguments and binds the name to the list of them." (`lambda-rest-parameter.json`)

<a id="lambda-rest-parameter"></a>

### A lambda written with one name for its parameters takes any number of arguments, as a list, as (lambda args body) does in Scheme

Recorded 2026-11-21 in `history/notes/lambda-rest-parameter.json`.

**Context.** The probe of R7RS-small 4.1.4 found that `["lambda", "args", "args"]` was refused as not well-formed, where Scheme's `(lambda args args)` takes any number of arguments and binds `args` to the list of them. Library functions already take any number after the ones they need, as `array/make` and `func/partial` do, but a Lion function could not. On 2026-11-21 the user chose to build it.

**Decision.** A lambda written with one name in place of its list of parameters, `["lambda", "args", body]`, takes any number of arguments and binds the name to the list of them. Where an argument waits for a logic variable, the list waits with it, as a list written with `array/make` does, so the lambda gives in a rule, a query, or a `find` what it gives in plain code with the values in place. The solver's step works it out by its body as it does any lambda, with the name standing for the list of the arguments it is given. A snapshot writes it as its form. `func/callback` gives it every argument the host passes, and `func/apply` the items of its list.

**Consequences.** The case leaves `known.json`, and with it the last of the twenty differences from Scheme the R7RS-small probes found: ten are departures a decision names, and ten give what Scheme gives, so of the 36 cases probed, 26 give what Scheme gives and 10 differ, each as a decision names. A lambda with a list of parameters still takes exactly one argument for each. A lambda that takes some named arguments and then the rest, Scheme's `(lambda (a b . rest) body)`, is not built; its body can take the first items of its list.

**Alternatives considered.**

- A dotted list of parameters, such as ["a", ".", "rest"]. A string "." among the parameters would be a name everywhere else, and JSON has no pairs to make a dotted list of; one name in place of the list is the one form Scheme's own syntax maps to without a new marker.
- Leave lambdas to a fixed number of arguments. A function of any number of arguments is ordinary in Scheme, and Lion's own library has them, so a program could not write one of its own.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `lambda-rest-parameter`: `one-name-for-all`. "A lambda written with one name in place of its list of parameters, `["lambda", "args", body]`, takes any number of arguments and binds the name to the list of them."
- Holds when Lion is run: `r7rs-4.1.4-lambda-rest-parameter` is `list`. "A lambda written with one name in place of its list of parameters, `["lambda", "args", body]`, takes any number of arguments and binds the name to the list of them."
- Holds when Lion is run: rule `same-as-plain-code` holds. "Where an argument waits for a logic variable, the list waits with it, as a list written with `array/make` does, so the lambda gives in a rule, a query, or a `find` what it gives in plain code with the values in place."
- Stated, not checked by running Lion: `r7rs-cases-differing` is 10. "of the 36 cases probed, 26 give what Scheme gives and 10 differ, each as a decision names"

<a id="fixing-pays-off"></a>

## fixing-pays-off

Now: `fix-or-improve`.

- 2026-11-21 `fixing-pays-off`: `fix-or-improve` over `fixes-counted-apart`, `fixes-only-for-problem-directions`: "An experiment pays off when its version improved a score, or fixed a problem that one of its beliefs targeted" (`fixing-pays-off.json`)

<a id="fixing-pays-off"></a>

### An experiment pays off when it fixes a problem it targets, as when it improves a score

Recorded 2026-11-21 in `history/notes/fixing-pays-off.json`.

**Context.** The lion-reasoning skill counted an experiment as paying off only when its version improved a score. The improvement loop's first five experiments included three made to fix a problem, two flaky properties and two stale mutations, and each fixed what it aimed at while leaving the scores where they were, so the record counted them as misses and set two of the directions aside. A change made to fix something was judged by a measure it never aimed to move.

**Decision.** An experiment pays off when its version improved a score, or fixed a problem that one of its beliefs targeted: where the version answers the problem's question as the belief predicted. `paid_off` then names the problem's question, and a direction's misses, its patience, and its place in "Where should the next experiment go?" count both kinds of payoff. The improvement record takes the rule with the skill's core, in `improvement/steps/00-core.json`.

**Consequences.** The loop's three problem-fixing directions now each paid off once, and none is set aside. A direction that targets a problem and leaves it unfixed still misses unless it improved a score. `bun run loop status` builds the record's model again from its steps before it asks, so a changed step, the core among them, is never read from an old model.

**Alternatives considered.**

- Count fixes apart and leave misses as they were. A direction would still be set aside for doing what it was for, and "Where should the next experiment go?" would rank it below directions never tried.
- Judge a direction that addresses problems only by its fixes. One experiment can fix a problem and improve a score, and both are what it gained.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `fixing-pays-off`: `fix-or-improve`. "An experiment pays off when its version improved a score, or fixed a problem that one of its beliefs targeted"
- Stated, not checked by running Lion: `reasoning-fix-pays-off` is `paid-off`. "`paid_off` then names the problem's question, and a direction's misses, its patience, and its place in "Where should the next experiment go?" count both kinds of payoff"
- Stated, not checked by running Lion: `loop-status-replays` exists. "`bun run loop status` builds the record's model again from its steps before it asks"

<a id="scale-hub-join"></a>

## scale-hub-join

Now: `scale-workload`.

- 2026-11-21 `scale-hub-join`: `scale-workload` over `bench-benchmark`, `research-probe-only`: "`bun run scale` times a second join, the triangles among n edges with each node linked to and from two hubs, laid out as the join-gap run's generator lays them." (`scale-hub-join.json`)

<a id="scale-hub-join"></a>

### The scale times the triangles of a graph whose nodes all link to two hubs

Recorded 2026-11-21 in `history/notes/scale-hub-join.json`.

**Context.** The research run `join-gap` (2026-11-19) measured the triangle query on a graph whose every node is linked to and from two hub nodes: 15,010 ms at 19,983 edges, growing as n^1.9, against 36 ms and n^0.9 on scattered edges. The research model ranks worst-case optimal joins, which close that gap, among the first ideas left to build, and the improvement record holds the direction `joins`. No instrument of the loop could see the gap: the requirement that no workload of `bun run scale` grows faster than the facts timed only triangles among scattered edges, and `bun run bench` has no join of that shape.

**Decision.** `bun run scale` times a second join, the triangles among n edges with each node linked to and from two hubs, laid out as the join-gap run's generator lays them. It is an instrument change of its own: committed, and observed by the record, before any change to the engine, so the observation before an experiment on joins shows what the gap costs.

**Consequences.** Until the gap closes, the workload is stopped at 100,000 edges, so the requirement `workloads faster than linear` fails and no score of a version counts. That is the gap stated the way the loop states its constraints, and a later change that brings it back fails the same requirement.

**Alternatives considered.**

- Add the hub graph to `bun run bench`. The bench total sums every benchmark, so one more would make each earlier version's total incomparable, and a time at one size says nothing of how it grows.
- Keep the gap in the research probe alone. `research/probes/hubs/time.mjs` times the CLI by hand, outside the loop, so nothing would keep a later change from bringing the gap back.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `scale-hub-join`: `scale-workload`. "`bun run scale` times a second join, the triangles among n edges with each node linked to and from two hubs, laid out as the join-gap run's generator lays them."
- Holds when Lion is run: `scale-hub-join` exists. "`bun run scale` times a second join, the triangles among n edges with each node linked to and from two hubs"

<a id="editor-views"></a>

## editor-views

Now: `graph-only`.

- 2026-11-22 `editor-views`: `graph-only` over `outline-inspector-and-source-views`: "The graph editor has no outline pane, inspector pane, or source view. They were not worth their upkeep for now" (`editor-views-not-kept.json`)

<a id="editor-views-not-kept"></a>

### The graph editor keeps no outline, inspector, or source view, for now

Recorded 2026-11-22 in `history/notes/editor-views-not-kept.json`.

**Context.** In September 2026 the graph editor lost its source view, in f27e671, and then its outline and inspector panes, in a564abc, when the semantic graph took the full width of the workspace. No decision was recorded, and when the README was corrected to say the editor no longer has them, the project record found three removals with no decision behind them.

**Decision.** The graph editor has no outline pane, inspector pane, or source view. They were not worth their upkeep for now, beside the graph that shows the same program. This may be reversed later, by a decision on the same question.

**Consequences.** The editor has one view of a program, the graph, to keep working with every feature of Lion. A reader who wants the program's JSON reads the file. Bringing a view back is a decision that reverses this one, with the upkeep it costs said there.

**Alternatives considered.**

- Keep the outline, the inspector, and the source view beside the graph. Each needed upkeep with every change to the editor and to Lion's forms, for what the graph already shows.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `editor-views`: `graph-only`. "The graph editor has no outline pane, inspector pane, or source view. They were not worth their upkeep for now"
- Stated, not checked by running Lion: `editor-outline-pane` is removed. "The graph editor has no outline pane, inspector pane, or source view."
- Stated, not checked by running Lion: `editor-inspector-pane` is removed. "The graph editor has no outline pane, inspector pane, or source view."
- Stated, not checked by running Lion: `editor-source-view` is removed. "The graph editor has no outline pane, inspector pane, or source view."

<a id="host-function-results"></a>

## host-function-results

Now: `any-value-at-runtime`.

- 2026-11-22 `host-function-results`: `any-value-at-runtime` over `json-or-function-only`, `converted-to-json`, `any-value-everywhere`: "A host function may give any value, and Lion checks none." (`host-values-at-runtime.json`)

<a id="host-values-at-runtime"></a>

### A host function may give any value, and plain code carries it as it is; the database and a question's answers hold data

Recorded 2026-11-22 in `history/notes/host-values-at-runtime.json`.

**Context.** In December 2025 the first evaluator failed on any value a call gave that was neither JSON nor a function. A commit soon after let a host function's `undefined` through, and no decision said what such a value is. In November 2026 the standard library was made to give only JSON values, never `undefined`, `NaN`, or `Infinity`, and query answers and derived rows were made to hold data only. Lion already had values JSON cannot hold besides functions: a promise `delay` makes, an unknown a rule invents, a fraction, an instance `object/new` makes, and the predicates `value/undefined?` and `value/symbol?`. A host's own values are often of that kind: a Date, a Map with keys that are not strings, a class instance with methods, a handle to a file or a connection. Run on Lion at the time, plain code carried each of them, in names, lists, records, and lambdas, and `=` compared them by identity; facts, derived rows, and answers refused them. But a message that showed such a value showed a Map as `{}` and `NaN` as `null`, and one that showed a bigint failed with JavaScript's own `TypeError: JSON.stringify cannot serialize BigInt` instead of Lion's error.

**Decision.** A host function may give any value, and Lion checks none. Plain code carries a value JSON cannot hold as it is: a name, a list, a record, a lambda's argument, and a function's result give back the very value, and `=` is true of it only for the same value, as Racket's `equal?` compares values it cannot look into. The standard library still gives only JSON values. What the logic database holds, a fact or a derived row, and what a question answers, a `query` or a `find`, stay data, as they are for a function: such a value there fails with Lion's error. A message shows such a value as its kind in angle brackets, as it shows a function as `<function>`: `<Map>`, `<Date>`, `<bigint>`, `<undefined>`, `<NaN>`.

**Consequences.** A host can pass its own values through a Lion program without converting them and losing what they are, and a call costs no check of what it gave. Such a value fails where it reaches the database, an answer, a condition, or a library function that needs data, not at the call that made it, and the message names its kind there. Two Maps with the same entries are not `=`. Every message can show every value. A program that keeps a host value keeps it in memory: it cannot be printed as JSON or saved in a snapshot.

**Alternatives considered.**

- Fail at the call on any value that is not JSON or a function, as the first evaluator did. A Date, a Map, a class instance, or a handle has no JSON form that keeps what it is, and `object/new` already makes instances; a host would have to convert every value it hands Lion, and every call would pay a deep check of what it gave.
- Convert at the call: a Date to its text, a Map to a record, undefined to null. Converting loses identity, methods, and keys that are not strings, and the value a program hands back to the host is no longer the one it was given.
- Allow such values in facts, derived rows, and answers too. A row is compared by value, indexed, and saved in a snapshot, which a host value cannot be in general; and among a relation call's arguments a value that is not data reads as a schema, so a host value there would be ambiguous.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `host-function-results`: `any-value-at-runtime`. "A host function may give any value, and Lion checks none."
- Holds when Lion is run: rule `values-are-json` holds. "A host function may give any value, and Lion checks none. Plain code carries a value JSON cannot hold as it is"
- Holds when Lion is run: `host-function-returns-undefined` is `undefined`. "A host function may give any value, and Lion checks none."
- Holds when Lion is run: `host-value-carried` is `same-value`. "a name, a list, a record, a lambda's argument, and a function's result give back the very value"
- Holds when Lion is run: `host-value-equality` is `identity`. "`=` is true of it only for the same value, as Racket's `equal?` compares values it cannot look into"
- Holds when Lion is run: `host-value-in-fact` is `error`. "What the logic database holds, a fact or a derived row, and what a question answers, a `query` or a `find`, stay data, as they are for a function: such a value there fails with Lion's error."
- Holds when Lion is run: `host-value-in-answer` is `error`. "What the logic database holds, a fact or a derived row, and what a question answers, a `query` or a `find`, stay data, as they are for a function: such a value there fails with Lion's error."
- Holds when Lion is run: `host-value-in-message` is `kind-in-angle-brackets`. "A message shows such a value as its kind in angle brackets, as it shows a function as `<function>`: `<Map>`, `<Date>`, `<bigint>`, `<undefined>`, `<NaN>`."

<a id="list-head-and-tail-names"></a>

## list-head-and-tail-names

Now: `head-tail`.

- 2026-11-22 `list-head-and-tail-names`: `head-tail` over `car-cdr`, `first-rest`: "Lion keeps `array/head` and `array/tail`." (`list-head-and-tail.json`)

<a id="list-head-and-tail"></a>

### A list's first item and the items after it are its head and its tail

Recorded 2026-11-22 in `history/notes/list-head-and-tail.json`.

**Context.** In December 2025 the list module's `first` and `rest` were renamed `head` and `tail`, in 3dc63b1, a commit that gave no reason. They are `array/head` and `array/tail` since the library's names took their modules: `["array/head", ["array/make", 1, 2, 3]]` gives `1`, and `array/tail` gives `[2, 3]`. Scheme names them `car` and `cdr`, the parts of a pair; Racket's `racket/list` adds `first` and `rest`; Haskell, Elm, Scala, and F# call them head and tail. The project record found the removal of `first` and `rest` with no decision behind it.

**Decision.** Lion keeps `array/head` and `array/tail`. They do what Racket's `first` and `rest` and Scheme's `car` and `cdr` do on a list that has an item, and fail on one that has none.

**Consequences.** The names are the ones most languages with lists use for these two functions. A Scheme or Racket programmer looks them up once. Programs that use `array/head` and `array/tail` keep working.

**Alternatives considered.**

- Name them `array/car` and `array/cdr`, as Scheme does. They name the two parts of a pair, and a Lion list is a JSON array, not a chain of pairs.
- Name them `array/first` and `array/rest`, as Racket does. Renaming them back would break every program that uses `array/head` and `array/tail`, for names no clearer than these.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `list-head-and-tail-names`: `head-tail`. "Lion keeps `array/head` and `array/tail`."
- Holds when Lion is run: `first` is removed. "In December 2025 the list module's `first` and `rest` were renamed `head` and `tail`"
- Holds when Lion is run: `rest` is removed. "In December 2025 the list module's `first` and `rest` were renamed `head` and `tail`"
- Holds when Lion is run: `array/head` exists. "Lion keeps `array/head` and `array/tail`."
- Holds when Lion is run: `array/tail` exists. "Lion keeps `array/head` and `array/tail`."

<a id="too-few-arguments"></a>

## too-few-arguments

Now: `error`.

- 2026-11-22 `too-few-arguments`: `error` over `automatic-currying`, `curried-special-forms`: "Lion does not curry by itself. A call with fewer arguments than its function takes fails, for a special form, a lambda, and a library function alike." (`explicit-currying-only.json`)

<a id="explicit-currying-only"></a>

### Lion curries only when a program asks: a call with too few arguments fails

Recorded 2026-11-22 in `history/notes/explicit-currying-only.json`.

**Context.** In December 2025 the first evaluator gave a curried function for a special form called with no arguments, so `["quote"]` and `["eval"]` gave functions that took them. A commit soon after made both fail instead and rewrote their tests, still named 'should return a curried function', to expect the error; no commit withdrew the rule, so the project record still held it in force and found Lion breaking it. Since then every function takes as many arguments as it says: a lambda, a library function, a relation, a schema, and a graph algorithm each fail a call with fewer, in one form of message, and `func/partial` gives a function the arguments it has and takes the rest later.

**Decision.** Lion does not curry by itself. A call with fewer arguments than its function takes fails, for a special form, a lambda, and a library function alike. A program that wants a function of the arguments still to come asks for one, with `func/partial` or a lambda: `[["func/partial", "number/subtract", 10], 3]` gives `7`.

**Consequences.** A missing argument fails where the call is written, instead of becoming a function that travels on and fails, or gives a wrong value, somewhere else. `["quote"]` and `["eval"]` fail as any other call with too few arguments does. Currying is still one call away, and reads as what it is.

**Alternatives considered.**

- Curry automatically: a function given fewer arguments than it takes gives a function of the rest. A forgotten argument then gives a function where a value was meant, and the error shows far from its cause; Scheme and Racket fail such a call too, and curry only when asked.
- Curry only special forms given no arguments, as the first evaluator did. It is a rule for a few forms that no other function follows, so a reader has to know which calls curry.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `too-few-arguments`: `error`. "Lion does not curry by itself. A call with fewer arguments than its function takes fails, for a special form, a lambda, and a library function alike."
- Stated, not checked by running Lion: rule `automatic-currying` is withdrawn. "Lion does not curry by itself."
- Holds when Lion is run: rule `explicit-currying` holds. "A call with fewer arguments than its function takes fails, for a special form, a lambda, and a library function alike. A program that wants a function of the arguments still to come asks for one, with `func/partial` or a lambda"
- Holds when Lion is run: `quote-no-arguments` is `error`. "`["quote"]` and `["eval"]` fail as any other call with too few arguments does."
- Holds when Lion is run: `eval-no-arguments` is `error`. "`["quote"]` and `["eval"]` fail as any other call with too few arguments does."
- Holds when Lion is run: `func-partial-call` is `call-to-wrapped-function`. "`[["func/partial", "number/subtract", 10], 3]` gives `7`"

<a id="playground-api-key-storage"></a>

## playground-api-key-storage

Now: `tab-memory`.

- 2026-11-22 `playground-api-key-storage`: `tab-memory` over `server-side-session`, `local-storage`: "The playground keeps the key in the tab." (`playground-key-in-the-tab.json`)

<a id="playground-key-in-the-tab"></a>

### The editor's Jev playground holds the user's own API key in the tab, and its server only passes it on

Recorded 2026-11-22 in `history/notes/playground-key-in-the-tab.json`.

**Context.** The vendored typesafe-ai skill says to keep API credentials server-side in web apps. The graph editor's Jev playground, since September 2026, asks the person running a program for their own TypeSafe key, keeps it only in the tab's memory, never in `localStorage`, and sends it with each request to the editor's own route `/api/typesafe`, which passes it on as the `Authorization` header to the TypeSafe API for two routes, listing the models and asking System One, and keeps nothing. The project record found the playground breaking the skill's rule.

**Decision.** The playground keeps the key in the tab. The skill's rule is for an app's own key, which its users must not see; the playground has no key of its own. Each person brings theirs, and a key they typed into the page is already in their browser. The rule holds for an app's own credentials, and the playground's key that each person brings is its exception.

**Consequences.** The key is gone when the tab closes, and a reload asks for it again. The editor's server stores no secret and passes on only two routes. While the tab is open, a script on the editor's page could read the key, as it could read anything typed there.

**Alternatives considered.**

- Keep the key server-side, in a session the editor's server holds. The editor would become a store of other people's secrets, for a key each of them already holds in their own browser.
- Keep the key in `localStorage`, so it survives a reload. It would outlive the tab on a shared machine, and any script on the page's origin could read it later.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `playground-api-key-storage`: `tab-memory`. "The playground keeps the key in the tab."
- Holds when Lion is run: rule `api-credentials-server-side` holds. "The rule holds for an app's own credentials, and the playground's key that each person brings is its exception."
- Holds when Lion is run: `editor-jev-api-key-storage` is `tab-memory`. "The playground keeps the key in the tab."

<a id="recursive-lambda-closing"></a>

## recursive-lambda-closing

Now: `scoped-scc-block`.

- 2026-11-23 `recursive-lambda-closing`: `scoped-scc-block` over `unclosed-dynamic-lookup`, `top-level-defines`: "Detect strongly connected cycles of lambdas (including cycles passing through `func/partial`, arrays, records, or aliases) when closing values for rules, invariants, and snapshots, and rewrite each cycle into a lexically hygienic self-contained block `[[lambda, outerNames, [begin, [define, ...], ..., root]], ...outerValues]`." (`recursive-lambda-snapshots.json`)

<a id="recursive-lambda-snapshots"></a>

### Close recursive and mutually recursive lambdas into self-contained blocks for rules and snapshots

Recorded 2026-11-23 in `history/notes/recursive-lambda-snapshots.json`.

**Context.** When a rule or invariant held a lambda, Lion replaced free names with their values so snapshots could write the rule and redefining a name later did not change it. Previously, a lambda that called itself (directly or through a mutual cycle) was left unclosed: it looked its own name up dynamically on every run, could not be saved in a snapshot, had no canonical rule key for deduplication or retraction, and was one of only three remaining exceptions on the interop grid.

**Decision.** Detect strongly connected cycles of lambdas (including cycles passing through `func/partial`, arrays, records, or aliases) when closing values for rules, invariants, and snapshots, and rewrite each cycle into a lexically hygienic self-contained block `[[lambda, outerNames, [begin, [define, ...], ..., root]], ...outerValues]`. Mark that outer wrapper as `scoped` so `writeCall` preserves the wrapper even when `outerNames` is empty, keeping the inner `define` bindings lexically private. Reuse safe original binding names so repeated snapshot/reload cycles are idempotent.

**Consequences.** Self-recursive and mutually recursive lambdas are closed into self-contained blocks when a rule is written, so redefining a name later does not change the rule, and a snapshot writes a rule holding a recursive or mutually recursive lambda as a self-contained block that reloads, deduplicates, and retracts cleanly. Interop grid exceptions drop from 3 to 2 (`recursive function × snapshot` is eliminated). Only unnamable host functions remain unwritable by `snapshot`.

**Alternatives considered.**

- Keep recursive lambdas unclosed and refuse to snapshot rules containing them. Leaves a surprising gap where any rule using a recursive helper function fails on `snapshot`, breaks `--database` persistence, and cannot be deduplicated or retracted by equality.
- Emit top-level `define` forms in the snapshot for recursive lambdas. Top-level bindings would pollute the loaded environment and risk colliding with user names on reload; wrapping the cycle in a `scoped` `lambda`/`begin` keeps every internal name private.

**What it asserts, checked.**

- Stated, not checked by running Lion: `recursive-lambda-snapshots` exists. "Self-recursive and mutually recursive lambdas are closed into self-contained blocks when a rule is written, so redefining a name later does not change the rule, and a snapshot writes a rule holding a recursive or mutually recursive lambda as a self-contained block that reloads, deduplicates, and retracts cleanly."
- Stated, not checked by running Lion: decided `recursive-lambda-closing`: `scoped-scc-block`. "Detect strongly connected cycles of lambdas (including cycles passing through `func/partial`, arrays, records, or aliases) when closing values for rules, invariants, and snapshots, and rewrite each cycle into a lexically hygienic self-contained block `[[lambda, outerNames, [begin, [define, ...], ..., root]], ...outerValues]`."
- Holds when Lion is run: `recursive-lambda-name-in-rule` is `closed`. "Self-recursive and mutually recursive lambdas are closed into self-contained blocks when a rule is written, so redefining a name later does not change the rule"
- Holds when Lion is run: `snapshot-rule-holding-recursive-lambda` is `written`. "a snapshot writes a rule holding a recursive or mutually recursive lambda as a self-contained block that reloads, deduplicates, and retracts cleanly."

<a id="negation-through-recursion"></a>

## negation-through-recursion

Now: `well-founded-semantics`.

- 2026-11-28 `negation-through-recursion`: `well-founded-semantics` over `stratified-only`, `unrestricted-questions`: "Pure negative goals (`["not", goal]` whose recursive mentions appear strictly positively) are allowed through recursion in plain Datalog strata and evaluate under three-valued Well-Founded Semantics (Van Gelder, Ross, and Schlipf's alternating fixpoint)" (`well-founded-and-fold-induction.json`)

<a id="well-founded-and-fold-induction"></a>

### Pure recursive negation uses well-founded semantics, and list folds induct by snoc

Recorded 2026-11-28 in `history/notes/well-founded-and-fold-induction.json`.

**Context.** Under `stratified-questions`, every question—including a goal under `not`—was refused through recursion, so classic well-founded Datalog programs such as the win-move game (`win(x) :- move(x, y), not win(y)`) could not be written as rules. Independently, structural induction over unbounded `schema/arrayOf` lists only supported one-lookahead cons recursion and scalar/truth return sorts, so proving an `array/reduce` insertion sort over every list length required a helper lemma that the prover did not synthesize.

**Decision.** Pure negative goals (`["not", goal]` whose recursive mentions appear strictly positively) are allowed through recursion in plain Datalog strata and evaluate under three-valued Well-Founded Semantics (Van Gelder, Ross, and Schlipf's alternating fixpoint): positive atoms read the definitely-true set `T`, `not` reads the complement of the possibly-true upper bound `U`, and cyclic tuples in `U \ T` remain undecided. Other questions (`find`, `why`, `assuming`, goals used as values, relations handed to functions, and negation inside cycles with aggregates, existential invention, or equality rules) remain stratified and refused through recursion. For universal proofs over unbounded `schema/arrayOf` lists, structural induction now supports list-returning recursive helpers, two-lookahead list constructors (`[]`, `[h]`, `[h1, h2 | t2]`), snoc-fold induction for pure `array/reduce` folds with nested structural induction on the accumulator, and bounded list counterexample search up to length 8.

**Consequences.** Every stratified program is unaffected (with `U === T` and zero overhead). Recursive negation has a unique, order-independent three-valued model that integrates with downstream rules, `find`, `why` (marking undecided negative stops instead of falsely marking them `given`), incremental `maintain` / `assuming`, goal-directed queries, and CALM analysis (`negation` coordination point). Insertion sort over arbitrary integer lists is proved automatically while buggy threshold or comparison variants are disproved, bringing the public capability corpus to 57/57 (100%).

**Alternatives considered.**

- Keep `not` stratified and require users to hand-code an alternating fixpoint in plain code. Win-move and other well-founded Datalog rules could not be expressed declaratively as rules.
- Allow arbitrary questions (`find`, goals used as values, or aggregates) through recursive negation. Non-pure questions and aggregates are not antimonotone in general, so Van Gelder's alternating fixpoint would not converge to a unique well-founded model.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `negation-through-recursion`: `well-founded-semantics`. "Pure negative goals (`["not", goal]` whose recursive mentions appear strictly positively) are allowed through recursion in plain Datalog strata and evaluate under three-valued Well-Founded Semantics (Van Gelder, Ross, and Schlipf's alternating fixpoint)"
- Holds when Lion is run: rule `well-founded-negation` holds. "Pure negative goals (`["not", goal]` whose recursive mentions appear strictly positively) are allowed through recursion in plain Datalog strata and evaluate under three-valued Well-Founded Semantics (Van Gelder, Ross, and Schlipf's alternating fixpoint): positive atoms read the definitely-true set `T`, `not` reads the complement of the possibly-true upper bound `U`, and cyclic tuples in `U \ T` remain undecided."
- Stated, not checked by running Lion: rule `stratified-questions` is withdrawn. "Under `stratified-questions`, every question—including a goal under `not`—was refused through recursion"
- Holds when Lion is run: `negation-through-recursion` is `accepted`. "Pure negative goals (`["not", goal]` whose recursive mentions appear strictly positively) are allowed through recursion in plain Datalog strata"
- Stated, not checked by running Lion: `list-snoc-fold-induction` is `supported`. "For universal proofs over unbounded `schema/arrayOf` lists, structural induction now supports list-returning recursive helpers, two-lookahead list constructors (`[]`, `[h]`, `[h1, h2 | t2]`), snoc-fold induction for pure `array/reduce` folds with nested structural induction on the accumulator, and bounded list counterexample search up to length 8."

<a id="repl-live-server-transport"></a>

## repl-live-server-transport

Now: `cors-direct-client`.

- 2026-11-28 `repl-live-server-transport`: `cors-direct-client` over `nitro-proxy`, `cli-workspace-dep`: "Add permissive CORS headers and unauthenticated `OPTIONS` 204 preflight handling to `packages/cli/src/server.ts` across JSON, SSE, and MCP routes, fix `LionClient` to wrap `globalThis.fetch` and invoke `fetchFn` unbound so browser `window.fetch` works natively, and add a collapsible Live Lion Server drawer (`useLiveServer` + `LiveServerPanel`) to the Fold Map Graph Editor header and command palette" (`repl-live-server.json`)

<a id="repl-live-server"></a>

### Fold Map Graph Editor connects to live lion serve over CORS-enabled HTTP and SSE

Recorded 2026-11-28 in `history/notes/repl-live-server.json`.

**Context.** The Fold Map Graph Editor (`@lionlang/repl`) evaluated documents only in an in-browser worker, while `lion serve` already exposed stateful durable commits, copy-on-write branches, reactive SSE `watch` subscriptions, CALM monotonicity analysis, and Prolly Merkle roots via HTTP and `@lionlang/cli/client` (`LionClient`). Two gaps prevented direct browser connections: `packages/cli/src/server.ts` omitted CORS headers and `OPTIONS` preflight responses, and `LionClient` invoked `this.fetchFn(...)` without preserving the browser `window` receiver, throwing `Illegal invocation` on `window.fetch`.

**Decision.** Add permissive CORS headers and unauthenticated `OPTIONS` 204 preflight handling to `packages/cli/src/server.ts` across JSON, SSE, and MCP routes, fix `LionClient` to wrap `globalThis.fetch` and invoke `fetchFn` unbound so browser `window.fetch` works natively, and add a collapsible Live Lion Server drawer (`useLiveServer` + `LiveServerPanel`) to the Fold Map Graph Editor header and command palette for connecting (`baseUrl`, optional `tenantId` and in-memory bearer token), evaluating or committing the current document, streaming live SSE `watch` deltas, forking/merging/deleting branches, and inspecting CALM monotonicity and Prolly Merkle roots.

**Consequences.** Browser-hosted tools including `@lionlang/repl` can talk directly to any local or remote `lion serve` instance without a proxy, while local in-browser evaluation remains the default offline experience. `@lionlang/repl` reuses `packages/cli/src/client.ts` directly without introducing a circular workspace build dependency with `@lionlang/cli`.

**Alternatives considered.**

- Add `@lionlang/cli` as a workspace dependency of `@lionlang/repl`. `@lionlang/cli` already depends on `@lionlang/repl` to bundle `../repl/.output` for `lion edit`, which would create a circular build graph.
- Proxy `lion serve` requests through Nitro server routes in `@lionlang/repl`. Adding standard CORS + preflight headers directly to `lion serve` lets any browser app and `@lionlang/cli/client` connect directly with zero server-side proxy glue.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `repl-live-server-transport`: `cors-direct-client`. "Add permissive CORS headers and unauthenticated `OPTIONS` 204 preflight handling to `packages/cli/src/server.ts` across JSON, SSE, and MCP routes, fix `LionClient` to wrap `globalThis.fetch` and invoke `fetchFn` unbound so browser `window.fetch` works natively, and add a collapsible Live Lion Server drawer (`useLiveServer` + `LiveServerPanel`) to the Fold Map Graph Editor header and command palette"
- Stated, not checked by running Lion: `lion-serve-cors` is `supported`. "Add permissive CORS headers and unauthenticated `OPTIONS` 204 preflight handling to `packages/cli/src/server.ts` across JSON, SSE, and MCP routes"
- Stated, not checked by running Lion: `repl-live-server` is `supported`. "add a collapsible Live Lion Server drawer (`useLiveServer` + `LiveServerPanel`) to the Fold Map Graph Editor header and command palette for connecting (`baseUrl`, optional `tenantId` and in-memory bearer token), evaluating or committing the current document, streaming live SSE `watch` deltas, forking/merging/deleting branches, and inspecting CALM monotonicity and Prolly Merkle roots."

<a id="custom-relation-merge-lambdas"></a>

## custom-relation-merge-lambdas

Now: `solver-certified-aci`.

- 2026-11-28 `custom-relation-merge-lambdas`: `solver-certified-aci` over `trusted-user-flag`, `built-in-aggregates-only`: "Keyed relations' `merge` option accepts two-argument lambdas `["lambda", ["a", "b"], ...]` alongside built-in `aggregate/*` strings; Lion's symbolic solver automatically checks associativity, commutativity, and idempotence (ACI) over declared parameter/column schemas (or monomorphic scalar sorts), certifying proved ACI merges as CALM-confluent and eligible for monotone recursion while classifying uncertified merges as coordinated." (`contracts-aci-merges-action-invariants-wcoj.json`)

<a id="contracts-aci-merges-action-invariants-wcoj"></a>

### Lambda return contracts, solver-certified ACI merge lambdas, two-state action invariants, and worst-case optimal multi-way joins

Recorded 2026-11-28 in `history/notes/contracts-aci-merges-action-invariants-wcoj.json`.

**Context.** Lion previously supported parameter contracts on `lambda` (`["lambda", [["n", schema]], body]`) with caller blame, built-in `aggregate/*` relation merges, single-state post-commit invariants, and binary lookahead (`fewest`) on relation joins. Research runs on Lean 4 and TLA+ identified four high-leverage extensions that compose directly with Lion's existing schema, solver, CALM, and Datalog machinery.

**Decision.** 1) `lambda` accepts an optional fourth element `returnSchema` (on both parameter-array and rest-parameter lambdas) that checks the returned value with `schema/assert` before leaving the function, blaming the callee first (`(in "callee", called from "caller")`), and is verified symbolically by `proof/prove`. 2) Keyed relations' `merge` option accepts two-argument lambdas `["lambda", ["a", "b"], ...]` alongside built-in `aggregate/*` strings; Lion's symbolic solver automatically checks associativity, commutativity, and idempotence (ACI) over declared parameter/column schemas (or monomorphic scalar sorts), certifying proved ACI merges as CALM-confluent and eligible for monotone recursion while classifying uncertified merges as coordinated. 3) A new special form `["was", goal]` evaluates `goal` against the pre-change database state (`model.before`) inside `invariant` (expressing TLA+ two-state action properties `[][A]_v` with atomic rollback and stuttering semantics when declared) and inside `assuming` (observing counterfactual diffs). 4) Contiguous multi-way positive relation joins (4+ atoms, ternary+ relations, or asymmetric 3-way joins) run variable-at-a-time Generic Join intersection using `TupleSet` hash indexes and preserve canonical slot order.

**Consequences.** All four features integrate across plain code, Datalog rules, `find`, `assuming`, `journal.commit`, snapshots (`saveDatabase`/`loadDatabase`), static analysis (`analyze`), and CALM analysis (`analyzeCalm`). Existing single-state invariants, built-in aggregates, and 2-atom joins incur zero overhead.

**Alternatives considered.**

- Check return contracts at call sites rather than inside the lambda frame. Blaming the caller when a function violates its own return contract breaks symmetric Racket-style contract blame.
- Trust user-annotated `@aci` flags on custom merge lambdas without solver proof. Unchecked annotations would let non-commutative or non-associative merges enter CALM-confluent sync and monotone recursion; Lion's symbolic solver already proves ACI automatically.
- Introduce a separate `action-invariant` special form instead of `was`. A composable `["was", goal]` form reuses `invariant`, `assuming`, `not`, `and`, `or`, `exists`, and snapshots under one rule.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `lambda-return-contracts`: `optional-fourth-element-callee-blame`. "`lambda` accepts an optional fourth element `returnSchema` (on both parameter-array and rest-parameter lambdas) that checks the returned value with `schema/assert` before leaving the function, blaming the callee first (`(in "callee", called from "caller")`), and is verified symbolically by `proof/prove`."
- Stated, not checked by running Lion: decided `custom-relation-merge-lambdas`: `solver-certified-aci`. "Keyed relations' `merge` option accepts two-argument lambdas `["lambda", ["a", "b"], ...]` alongside built-in `aggregate/*` strings; Lion's symbolic solver automatically checks associativity, commutativity, and idempotence (ACI) over declared parameter/column schemas (or monomorphic scalar sorts), certifying proved ACI merges as CALM-confluent and eligible for monotone recursion while classifying uncertified merges as coordinated."
- Stated, not checked by running Lion: decided `two-state-action-invariants`: `was-goal-form`. "A new special form `["was", goal]` evaluates `goal` against the pre-change database state (`model.before`) inside `invariant` (expressing TLA+ two-state action properties `[][A]_v` with atomic rollback and stuttering semantics when declared) and inside `assuming` (observing counterfactual diffs)."
- Stated, not checked by running Lion: decided `multi-way-join-execution`: `generic-join-variable-intersection`. "Contiguous multi-way positive relation joins (4+ atoms, ternary+ relations, or asymmetric 3-way joins) run variable-at-a-time Generic Join intersection using `TupleSet` hash indexes and preserve canonical slot order."

<a id="lambda-return-contracts"></a>

## lambda-return-contracts

Now: `optional-fourth-element-callee-blame`.

- 2026-11-28 `lambda-return-contracts`: `optional-fourth-element-callee-blame` over `caller-site-wrapping`, `no-return-contracts`: "`lambda` accepts an optional fourth element `returnSchema` (on both parameter-array and rest-parameter lambdas) that checks the returned value with `schema/assert` before leaving the function, blaming the callee first (`(in "callee", called from "caller")`), and is verified symbolically by `proof/prove`." (`contracts-aci-merges-action-invariants-wcoj.json`)

<a id="multi-way-join-execution"></a>

## multi-way-join-execution

Now: `generic-join-variable-intersection`.

- 2026-11-28 `multi-way-join-execution`: `generic-join-variable-intersection` over `binary-lookahead-only`: "Contiguous multi-way positive relation joins (4+ atoms, ternary+ relations, or asymmetric 3-way joins) run variable-at-a-time Generic Join intersection using `TupleSet` hash indexes and preserve canonical slot order." (`contracts-aci-merges-action-invariants-wcoj.json`)

<a id="two-state-action-invariants"></a>

## two-state-action-invariants

Now: `was-goal-form`.

- 2026-11-28 `two-state-action-invariants`: `was-goal-form` over `separate-action-invariant-form`, `single-state-invariants-only`: "A new special form `["was", goal]` evaluates `goal` against the pre-change database state (`model.before`) inside `invariant` (expressing TLA+ two-state action properties `[][A]_v` with atomic rollback and stuttering semantics when declared) and inside `assuming` (observing counterfactual diffs)." (`contracts-aci-merges-action-invariants-wcoj.json`)

<a id="constrained-decoding-program-schema"></a>

## constrained-decoding-program-schema

Now: `dynamic-database-aware-json-schema`.

- 2026-11-28 `constrained-decoding-program-schema`: `dynamic-database-aware-json-schema` over `static-schema-file`, `fact-tuples-only`: "Added `lionProgramJsonSchema` to `@lionlang/core/logic/json-schema` emitting a Draft 2020-12 JSON Schema for valid Lion programs in `full`, `query`, and `mutation` modes—enforcing exact arities for all 28 special forms, enumerating valid library function names to forbid hallucinated `module/fn` calls, and generating exact-arity call schemas for every declared database relation and schema." (`constrained-decoding-schema-and-tla-suite.json`)

<a id="constrained-decoding-schema-and-tla-suite"></a>

### Constrained-decoding Lion program JSON Schema and TLA+ / frontier capability suites

Recorded 2026-11-28 in `history/notes/constrained-decoding-schema-and-tla-suite.json`.

**Context.** AI agents generating Lion programs over structured outputs or MCP previously received only per-relation fact-tuple schemas from `databaseToJsonSchema`, leaving special-form shapes, valid `module/fn` library names, and declared relation call arities unconstrained during token decoding. Meanwhile, the capability corpus had not yet added tasks covering Lion's new return contracts, solver-certified custom ACI merges, Well-Founded Semantics, WCOJ 4-cliques, or TLA+ two-state transition benchmarks.

**Decision.** Added `lionProgramJsonSchema` to `@lionlang/core/logic/json-schema` emitting a Draft 2020-12 JSON Schema for valid Lion programs in `full`, `query`, and `mutation` modes—enforcing exact arities for all 28 special forms, enumerating valid library function names to forbid hallucinated `module/fn` calls, and generating exact-arity call schemas for every declared database relation and schema. Exposed it via `lion schema` in `@lionlang/cli`, `GET /v1/schema` in `lion serve`, and `lion_schema` in `lion mcp`. Expanded the capability corpus with 4 new public frontier tasks (`61/61`) and a new `tla-plus` outside benchmark suite (`3/3`, 71/71 total across all four suites), verifying that all 71 reference programs validate against `lionProgramJsonSchema`.

**Consequences.** LLM clients using JSON Schema structured outputs or grammar-constrained decoding can constrain token generation directly to valid, database-typed Lion programs, queries, or mutations without hallucinating stdlib names or relation arities. The capability ratchet now guards contracts, custom ACI merges, WFS, WCOJ, and TLA+ action/inductive properties alongside OpenRuleBench and SV-COMP.

**Alternatives considered.**

- Hand-maintain a static JSON Schema file outside `@lionlang/core`. A static file drifts from `SPECIAL_FORM_NAMES` and cannot emit exact-arity call schemas for a live `LogicDatabase`'s relations and schemas.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `constrained-decoding-program-schema`: `dynamic-database-aware-json-schema`. "Added `lionProgramJsonSchema` to `@lionlang/core/logic/json-schema` emitting a Draft 2020-12 JSON Schema for valid Lion programs in `full`, `query`, and `mutation` modes—enforcing exact arities for all 28 special forms, enumerating valid library function names to forbid hallucinated `module/fn` calls, and generating exact-arity call schemas for every declared database relation and schema."

<a id="quorum-wal-consensus"></a>

## quorum-wal-consensus

Now: `in-memory-raft-over-journal-with-pluggable-transport`.

- 2026-11-28 `quorum-wal-consensus`: `in-memory-raft-over-journal-with-pluggable-transport` over `single-writer-only`, `io-coupled-raft-library`: "Added an in-memory, zero-I/O Raft-style Quorum WAL consensus module (`@lionlang/core/logic/quorum`) wrapping `JournaledDatabase` with a pluggable `QuorumTransport`, enforcing election safety, log matching, conflict truncation, stale-leader fencing, majority quorum ack before advancing `commitIndex`, and copy-on-write preview validation so invalid transactions fail without polluting the WAL." (`quorum-wal-and-repl-prolly-diff.json`)

<a id="quorum-wal-and-repl-prolly-diff"></a>

### Quorum WAL consensus and live Prolly Merkle diff & peer sync in @lionlang/repl

Recorded 2026-11-28 in `history/notes/quorum-wal-and-repl-prolly-diff.json`.

**Context.** Lion's CALM analyzer separates monotone/ACI-lattice confluent relations (which sync coordination-free via Prolly Merkle diffs) from coordinated relations (`not`, aggregates, retractions, invariants) that require a single linearizable order. Previously `lion serve` supported only a single writer with SWMR read replicas, leaving coordinated writes with a single point of failure, and `@lionlang/repl` had no interactive UI to diff or sync divergent Prolly Merkle trees across branches or live peers.

**Decision.** Added an in-memory, zero-I/O Raft-style Quorum WAL consensus module (`@lionlang/core/logic/quorum`) wrapping `JournaledDatabase` with a pluggable `QuorumTransport`, enforcing election safety, log matching, conflict truncation, stale-leader fencing, majority quorum ack before advancing `commitIndex`, and copy-on-write preview validation so invalid transactions fail without polluting the WAL. Wired HTTP quorum RPCs (`/v1/quorum/{status,elect,replicate,vote,append}`) and CLI flags (`--quorum-node`, `--quorum-peer`) plus read-only O(diff) Prolly Merkle diff (`POST /v1/prolly/diff`) into `lion serve` and `LionClient`. Added a `Sync & Diff` tab and Draft 2020-12 JSON Schema inspector to `@lionlang/repl`'s Live Lion Server drawer for comparing local vs. remote Prolly Merkle roots, syncing confluent facts coordination-free, inspecting quorum state, and copying constrained-decoding schemas.

**Consequences.** Coordinated Lion databases now tolerate leader crashes and network partitions with linearizable majority commits while confluent relations continue syncing coordination-free over Prolly Merkle diffs; developers can inspect O(diff) Merkle divergences and trigger live peer sync directly from the REPL graph editor.

**Alternatives considered.**

- Embed networking or third-party Raft libraries directly in `@lionlang/core`. Violates Lion's core invariant that `@lionlang/core` stays strictly in-memory with zero I/O and prevents deterministic property-based verification of arbitrary network partitions and log-conflict recovery.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `quorum-wal-consensus`: `in-memory-raft-over-journal-with-pluggable-transport`. "Added an in-memory, zero-I/O Raft-style Quorum WAL consensus module (`@lionlang/core/logic/quorum`) wrapping `JournaledDatabase` with a pluggable `QuorumTransport`, enforcing election safety, log matching, conflict truncation, stale-leader fencing, majority quorum ack before advancing `commitIndex`, and copy-on-write preview validation so invalid transactions fail without polluting the WAL."

<a id="euf-congruence-closure-and-lemma-chaining"></a>

## euf-congruence-closure-and-lemma-chaining

Now: `ackermann-nelson-oppen-plus-weakmap-lemma-chaining`.

- 2026-11-29 `euf-congruence-closure-and-lemma-chaining`: `ackermann-nelson-oppen-plus-weakmap-lemma-chaining` over `separate-euf-solver`, `unverified-json-lemma-trust`: "Added a proof-producing E-graph and trusted kernel checker (`@lionlang/core/logic/euf` — `EGraph`, `CongruenceCertificate`, `checkCongruenceCertificate`) and integrated uninterpreted function variables (`?f` in call-head position inside closed solver steps) via Nelson-Oppen Ackermann congruence closure across `query`, `proof/prove`, `why`, `invariant`, and `assuming`." (`lean4-euf-lemmas-strong-induction.json`)

<a id="lean4-euf-lemmas-strong-induction"></a>

### EUF congruence closure, compositional lemma chaining, and strong remainder induction

Recorded 2026-11-29 in `history/notes/lean4-euf-lemmas-strong-induction.json`.

**Context.** Lion's Lean 4 research run ranked grind-style congruence closure + E-matching first, followed by compositional lemma chaining and well-founded / lexicographic termination measures. Previously, uninterpreted function calls (`["?f", "?x"]`) in closed universal queries were rejected by compile safety, `proof/prove` accepted no `{ using }` premises for composing previously proved lemmas, and `number/remainder` by an unknown divisor blocked inductive proofs such as Euclid's `gcd(a, b) > 0`.

**Decision.** Added a proof-producing E-graph and trusted kernel checker (`@lionlang/core/logic/euf` — `EGraph`, `CongruenceCertificate`, `checkCongruenceCertificate`) and integrated uninterpreted function variables (`?f` in call-head position inside closed solver steps) via Nelson-Oppen Ackermann congruence closure across `query`, `proof/prove`, `why`, `invariant`, and `assuming`. Extended `proof/prove` to accept an optional `{ using: [...] }` record of kernel-verified proved results (tracked via a non-forgeable WeakMap registry), instantiating lemmas with shared nonlinear subterm abstraction and emitting kernel-checked `{ kind: "lemma", claim, proof, in }` certificates. Added sound guarded symbolic remainder (`0 <= r < b` for `b > 0`), strong numeric induction with generalized non-induction parameter instantiation, multi-candidate numeric induction search, and a lexicographic 2-argument termination guard in `induction.ts`.

**Consequences.** Lion now proves EUF + LIA congruence (`x = y => g(f(x)) = g(f(y))`, `f(x) = x => f(f(x)) = x`), chains previously proved lemmas into multi-variable nonlinear theorems (`a^2 + b^2 >= 0` from `x^2 >= 0`) with kernel-verified `lemma` certificates, and proves Euclid's `gcd(a, b) > 0` by strong remainder induction, all accepted by `proof/valid?`.

**Alternatives considered.**

- Introduce a separate uninterpreted-function solver outside the existing linear solver. Ackermann congruence axioms over the existing linear/equality solver give a complete QF_EUF + LIA + LRA decision procedure with zero new `Sym` kinds and immediate Farkas refutation certificates, while `EGraph` provides standalone proof-producing congruence and E-matching certificates.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `euf-congruence-closure-and-lemma-chaining`: `ackermann-nelson-oppen-plus-weakmap-lemma-chaining`. "Added a proof-producing E-graph and trusted kernel checker (`@lionlang/core/logic/euf` — `EGraph`, `CongruenceCertificate`, `checkCongruenceCertificate`) and integrated uninterpreted function variables (`?f` in call-head position inside closed solver steps) via Nelson-Oppen Ackermann congruence closure across `query`, `proof/prove`, `why`, `invariant`, and `assuming`."

<a id="tla-liveness-fairness-and-refinement"></a>

## tla-liveness-fairness-and-refinement

Now: `emerson-lei-scc-fair-cycles-with-kernel-certificates`.

- 2026-11-29 `tla-liveness-fairness-and-refinement`: `emerson-lei-scc-fair-cycles-with-kernel-certificates` over `bounded-k-step-liveness-unrolling`, `unchecked-liveness-booleans`: "Liveness reuses Lion's iterative Tarjan SCC (`stronglyConnected` in `strata.ts`) with Emerson-Lei fair-cycle elimination under TLA+ stuttering semantics (`⟨A⟩_vars` requires a state change), emitting either a kernel-verifiable `liveness` certificate (re-checked independently by `proof/valid?`) or an exact lasso counterexample (`prefix`, `cycle`)." (`tla-liveness-fairness-refinement.json`)

<a id="tla-liveness-fairness-refinement"></a>

### TLA+ temporal liveness under weak/strong fairness, stuttering-invariant refinement, and symmetry reduction

Recorded 2026-11-29 in `history/notes/tla-liveness-fairness-refinement.json`.

**Context.** Lion's TLA+ research run identified temporal liveness (`P ~> Q` under Weak Fairness `WF` and Strong Fairness `SF`), stuttering-invariant refinement checking (`Impl => Spec`), and TLC-style symmetry reduction as the highest-leverage model-checking gaps. Previously, Lion proved safety invariants and bounded step traces, but could not distinguish stuttering counterexamples from fair liveness progress or check finite-state refinement mappings with quotient symmetry reduction.

**Decision.** Added `@lionlang/core/logic/temporal` (`checkIndexedLeadsTo`, `checkLivenessCertificate`, `checkRefinementCertificate`, `proveLiveness`, `proveRefinement`) and exposed `proof/liveness` and `proof/refines` in `modules/proof.ts`. Liveness reuses Lion's iterative Tarjan SCC (`stronglyConnected` in `strata.ts`) with Emerson-Lei fair-cycle elimination under TLA+ stuttering semantics (`⟨A⟩_vars` requires a state change), emitting either a kernel-verifiable `liveness` certificate (re-checked independently by `proof/valid?`) or an exact lasso counterexample (`prefix`, `cycle`). Refinement checks concrete-to-abstract initial and transition correspondence on the fly during BFS while permitting stuttering steps (`map(s) = map(s')`), and both support an optional `symmetry` canonicalizer for TLC-style quotient exploration.

**Consequences.** Lion now proves temporal leads-to properties (`P ~> Q`) under `WF` and `SF`, constructs exact fair lasso counterexamples when fairness is insufficient, verifies stuttering-invariant refinement mappings (`Impl => Spec`) with kernel-checked `refinement` certificates, and collapses symmetric state spaces (such as 3-node mutual exclusion from 20 concrete states to 7 canonical equivalence classes).

**Alternatives considered.**

- Encode liveness solely as bounded k-step unrolling in the SMT solver. Bounded k-step unrolling cannot decide unbounded infinite-trace fairness (`WF`/`SF`) or distinguish stuttering cycles from fair progress; Emerson-Lei SCC elimination over the reachable transition graph is complete for finite-state temporal liveness and produces small kernel-verifiable certificates.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `tla-liveness-fairness-and-refinement`: `emerson-lei-scc-fair-cycles-with-kernel-certificates`. "Liveness reuses Lion's iterative Tarjan SCC (`stronglyConnected` in `strata.ts`) with Emerson-Lei fair-cycle elimination under TLA+ stuttering semantics (`⟨A⟩_vars` requires a state change), emitting either a kernel-verifiable `liveness` certificate (re-checked independently by `proof/valid?`) or an exact lasso counterexample (`prefix`, `cycle`)."

<a id="quorum-durability-and-prolly-install-snapshot"></a>

## quorum-durability-and-prolly-install-snapshot

Now: `object-store-quorum-state-and-prolly-install-snapshot`.

- 2026-11-29 `quorum-durability-and-prolly-install-snapshot`: `object-store-quorum-state-and-prolly-install-snapshot` over `ephemeral-in-memory-quorum-metadata`, `custom-snapshot-wire-format`: "Added a zero-I/O `QuorumStateStore` interface (`MemoryQuorumStateStore` and `ObjectStoreQuorumStateStore` backed by `ObjectStore`) and `QuorumNode.open()` to persist and recover Raft `term`, `votedFor`, log entries, `commitIndex`, and Prolly snapshot pointers on every consensus state transition (including durable `handleRequestVoteDurable`)." (`quorum-durability-and-prolly-snapshot.json`)

<a id="quorum-durability-and-prolly-snapshot"></a>

### Crash-durable Quorum WAL persistence and Prolly InstallSnapshot catch-up

Recorded 2026-11-29 in `history/notes/quorum-durability-and-prolly-snapshot.json`.

**Context.** Lion's Raft-style Quorum WAL (`QuorumNode` in `@lionlang/core/logic/quorum`) previously kept `term`, `votedFor`, and log entries solely in memory without log compaction or snapshot catch-up. Process restarts risked losing `votedFor` (election safety) or uncommitted WAL entries, and long-lived clusters could not compact old WAL prefixes or catch up partitioned followers without replaying the entire log from index 1.

**Decision.** Added a zero-I/O `QuorumStateStore` interface (`MemoryQuorumStateStore` and `ObjectStoreQuorumStateStore` backed by `ObjectStore`) and `QuorumNode.open()` to persist and recover Raft `term`, `votedFor`, log entries, `commitIndex`, and Prolly snapshot pointers on every consensus state transition (including durable `handleRequestVoteDurable`). Added snapshot-aware log indexing (`snapshotIndex`, `snapshotTerm`, `snapshotRoot`), `compactLog()`, `JournaledDatabase.installProllySnapshot()`, and Raft `InstallSnapshot` RPCs (`handleInstallSnapshot`, automatic leader fallback in `replicateToPeer`, plus HTTP `/v1/quorum/snapshot` and `/v1/quorum/compact` in `lion serve`) powered directly by Lion's existing content-addressed Prolly Merkle snapshots.

**Consequences.** Quorum nodes backed by any `ObjectStore` (`MemoryObjectStore`, `FileObjectStore`, `SqliteObjectStore`) now survive crashes and restarts without violating Raft election safety, leaders can compact committed WAL prefixes into Prolly snapshots, and lagging or newly restarted followers catch up automatically via `InstallSnapshot` followed by `AppendEntries` to converge to identical Prolly Merkle roots.

**Alternatives considered.**

- Introduce a bespoke binary snapshot format separate from Prolly trees. Reusing Lion's existing content-addressed Prolly Merkle root and block store (`snapshotDatabaseToProlly` / `loadDatabaseFromProlly`) keeps the format unified across checkpoints, peer diffing, and Raft `InstallSnapshot` with zero extra serialization layers.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `quorum-durability-and-prolly-install-snapshot`: `object-store-quorum-state-and-prolly-install-snapshot`. "Added a zero-I/O `QuorumStateStore` interface (`MemoryQuorumStateStore` and `ObjectStoreQuorumStateStore` backed by `ObjectStore`) and `QuorumNode.open()` to persist and recover Raft `term`, `votedFor`, log entries, `commitIndex`, and Prolly snapshot pointers on every consensus state transition (including durable `handleRequestVoteDurable`)."

<a id="hotspot-simplification-and-message-rule-coverage"></a>

## hotspot-simplification-and-message-rule-coverage

Now: `simplify-top-hotspots-and-zero-unread-messages`.

- 2026-11-29 `hotspot-simplification-and-message-rule-coverage`: `simplify-top-hotspots-and-zero-unread-messages` over `deferring-message-rules-and-complexity-cleanup`: "The hardest function complexity across the entire `@lionlang/core` codebase dropped from 23 to 17, nesting-weighted decisions dropped by 13, core messages dropped by 5 with 100% message-rule coverage (0 unread, 0 to unify), and all 1,654 research model claims verify with verbatim quotes against the updated Lean 4 and TLA+ probe runs." (`core-simplification-messages-and-probes.json`)

<a id="core-simplification-messages-and-probes"></a>

### Core hotspot simplification, 100% message-rule coverage, and Lean 4 / TLA+ research probe refresh

Recorded 2026-11-29 in `history/notes/core-simplification-messages-and-probes.json`.

**Context.** Tracks 1-3 added EUF congruence certificates, TLA+ liveness/refinement checking, and crash-durable Quorum WAL compaction/InstallSnapshot. Before closing the sequence, `measure` flagged four high-branch functions (`checkLivenessCertificate`, `checkCongruenceCertificate`, `invariantRowSchema`, `mergeBoundAcc`), 33 error messages lacked readings in `packages/metrics/src/message-rules.json`, and the Lean 4 and TLA+ research probes predated the newly shipped implementations.

**Decision.** Simplified `checkLivenessCertificate` (`logic/temporal.ts`), `checkCongruenceCertificate` (`logic/euf.ts`), `invariantRowSchema` and `mergeBoundAcc` (`logic/proof.ts`), unified 5 duplicate error messages in `logic/temporal.ts`, registered all remaining unread messages in `packages/metrics/src/message-rules.json` (reaching 0 unread and 0 to-unify across all 362 core messages and 200 rules), and refreshed the Lean 4 and TLA+ research probes (`lion-probes-ln-2026-11-29`, `lion-probes-tl-2026-11-29`, `research/steps/73-ln-tl-implemented.json`).

**Consequences.** The hardest function complexity across the entire `@lionlang/core` codebase dropped from 23 to 17, nesting-weighted decisions dropped by 13, core messages dropped by 5 with 100% message-rule coverage (0 unread, 0 to unify), and all 1,654 research model claims verify with verbatim quotes against the updated Lean 4 and TLA+ probe runs.

**Alternatives considered.**

- Leave unread messages and high-complexity certificate checkers for a later cleanup. Lion's complexity and message-rule metrics are designed to be kept at zero debt after every feature wave so every new error message maps to a stated rule and core hotspots stay bounded.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `hotspot-simplification-and-message-rule-coverage`: `simplify-top-hotspots-and-zero-unread-messages`. "The hardest function complexity across the entire `@lionlang/core` codebase dropped from 23 to 17, nesting-weighted decisions dropped by 13, core messages dropped by 5 with 100% message-rule coverage (0 unread, 0 to unify), and all 1,654 research model claims verify with verbatim quotes against the updated Lean 4 and TLA+ probe runs."

<a id="auto-ontology-guardrails-and-semantic-layer"></a>

## auto-ontology-guardrails-and-semantic-layer

Now: `first-class-relation-ontology-guardrails-and-ossie-interchange`.

- 2026-11-29 `auto-ontology-guardrails-and-semantic-layer`: `first-class-relation-ontology-guardrails-and-ossie-interchange` over `external-sidecar-catalog-only`: "Implemented all four tracks across `@lionlang/core` and `@lionlang/cli`: (A) deterministic aggregate join-fanout lint (`findJoinFanouts`) in `@lionlang/core/analysis/lint` combining declared keys and live database uniqueness profiling, wired into `lion check` and `lion_check`; (B) automatic empty-result single-filter probing (`probeEmptyQuery`) in `@lionlang/core/logic/ontology` surfacing case mismatches, type mismatches, numeric bounds, sample values, and conjunction-only emptiness, wired into `lion_eval` / `POST /v1/eval`; (C) governed relation ontology metadata (`description`, `synonyms`, `certified`, `references`) persisted losslessly across snapshots and Prolly trees, plus zero-I/O `profileRelationUniqueness`, `discoverForeignKeys` (with dense 0..16 domain guard), `findJoinPath`, `searchOntology`, and `checkAnswerable`, exposed via MCP tools `lion_search` and `lion_answerable` and HTTP `/v1/ontology/*`; (D) zero-dependency Apache Ossie 3-file YAML bundle export/import (`packages/cli/src/ossie.ts`) wired into `lion ossie export|import` and `/v1/ontology/ossie*`." (`auto-ontology-guardrails-and-semantic-layer.json`)

<a id="auto-ontology-guardrails-and-semantic-layer"></a>

### Auto-Ontology guardrails, semantic ontology layer, empty-result probing, and Apache Ossie interchange

Recorded 2026-11-29 in `history/notes/auto-ontology-guardrails-and-semantic-layer.json`.

**Context.** Our research pass on NVIDIA/auto-ontology (commit 6725131) identified four concrete mechanisms missing from Lion that directly address agent query failure modes: (1) silent aggregate inflation from many-to-one joins, (2) silent empty results from case/type/range literal mismatches, (3) governed relation ontology metadata with foreign-key discovery, join-path routing, semantic MCP search, and pre-flight answerability grading, and (4) portable Apache Ossie 3-file YAML semantic model interchange.

**Decision.** Implemented all four tracks across `@lionlang/core` and `@lionlang/cli`: (A) deterministic aggregate join-fanout lint (`findJoinFanouts`) in `@lionlang/core/analysis/lint` combining declared keys and live database uniqueness profiling, wired into `lion check` and `lion_check`; (B) automatic empty-result single-filter probing (`probeEmptyQuery`) in `@lionlang/core/logic/ontology` surfacing case mismatches, type mismatches, numeric bounds, sample values, and conjunction-only emptiness, wired into `lion_eval` / `POST /v1/eval`; (C) governed relation ontology metadata (`description`, `synonyms`, `certified`, `references`) persisted losslessly across snapshots and Prolly trees, plus zero-I/O `profileRelationUniqueness`, `discoverForeignKeys` (with dense 0..16 domain guard), `findJoinPath`, `searchOntology`, and `checkAnswerable`, exposed via MCP tools `lion_search` and `lion_answerable` and HTTP `/v1/ontology/*`; (D) zero-dependency Apache Ossie 3-file YAML bundle export/import (`packages/cli/src/ossie.ts`) wired into `lion ossie export|import` and `/v1/ontology/ossie*`.

**Consequences.** Running `bun run variants` across all 1,162 repository programs catches `research/probes/ao-join-fanout.json` with zero false positives. All 375 core messages map to 203 rules with 0 unread and 0 to unify. Relation ontology metadata round-trips losslessly through snapshots, Prolly trees, and Apache Ossie YAML bundles, and all 11 newly implemented Auto Ontology capabilities are verified in `research/steps/77-ao-implemented.json`.

**Alternatives considered.**

- Introduce a separate external YAML sidecar catalog disconnected from Lion relation declarations. Keeping optional `description`, `synonyms`, `certified`, and `references` directly on `relation` declarations makes ontology metadata first-class in snapshots, journals, Prolly trees, and `lion check`, while still exporting and importing cleanly to Apache Ossie YAML at the CLI/HTTP boundary.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `auto-ontology-guardrails-and-semantic-layer`: `first-class-relation-ontology-guardrails-and-ossie-interchange`. "Implemented all four tracks across `@lionlang/core` and `@lionlang/cli`: (A) deterministic aggregate join-fanout lint (`findJoinFanouts`) in `@lionlang/core/analysis/lint` combining declared keys and live database uniqueness profiling, wired into `lion check` and `lion_check`; (B) automatic empty-result single-filter probing (`probeEmptyQuery`) in `@lionlang/core/logic/ontology` surfacing case mismatches, type mismatches, numeric bounds, sample values, and conjunction-only emptiness, wired into `lion_eval` / `POST /v1/eval`; (C) governed relation ontology metadata (`description`, `synonyms`, `certified`, `references`) persisted losslessly across snapshots and Prolly trees, plus zero-I/O `profileRelationUniqueness`, `discoverForeignKeys` (with dense 0..16 domain guard), `findJoinPath`, `searchOntology`, and `checkAnswerable`, exposed via MCP tools `lion_search` and `lion_answerable` and HTTP `/v1/ontology/*`; (D) zero-dependency Apache Ossie 3-file YAML bundle export/import (`packages/cli/src/ossie.ts`) wired into `lion ossie export|import` and `/v1/ontology/ossie*`."

<a id="symbolic-verification-frontiers-and-spine-pushdown"></a>

## symbolic-verification-frontiers-and-spine-pushdown

Now: `native-kernel-certified-invariant-bmc-simp-sat-and-spine-semijoin-pushdown`.

- 2026-11-29 `symbolic-verification-frontiers-and-spine-pushdown`: `native-kernel-certified-invariant-bmc-simp-sat-and-spine-semijoin-pushdown` over `external-smt-binaries-and-full-spine-hydration`: "Implemented all four tracks in sequence: (1) added typed searchOntology, checkAnswerable, discoverForeignKeys, findJoinPath, exportOssie, importOssie, quorumCompact, and eval diagnostics to LionClient and fixed all tsc --noEmit errors across core, cli, and repl; (2) built the Ontology & Guardrails tab (packages/repl/src/editor/ontology-tab.tsx) and inline empty-result/fanout diagnostic cards in LiveServerPanel; (3) added proof/invariant and proof/bmc (packages/core/src/logic/bmc.ts), proof/simp (packages/core/src/logic/simp.ts), and proof/sat with 1-UIP CDCL and RUP certificates (packages/core/src/logic/sat.ts), all independently verified by proof/valid?; and (4) replaced single-atom ground lookup in database.ts with full iterative semi-join pushdown (packages/core/src/logic/spine-pushdown.ts) over LsmSpine." (`sdk-repl-ontology-symbolic-bmc-simp-sat-spine-pushdown.json`)

<a id="sdk-repl-ontology-symbolic-bmc-simp-sat-spine-pushdown"></a>

### LionClient ontology SDK, REPL Ontology & Guardrails UI, symbolic BMC/invariant/simp/SAT provers, and RelationSpine semi-join pushdown

Recorded 2026-11-29 in `history/notes/sdk-repl-ontology-symbolic-bmc-simp-sat-spine-pushdown.json`.

**Context.** Following the Lean 4, TLA+, Quorum WAL, and Auto-Ontology waves, four remaining gaps stood between Lion's engine and a clean v0.23.0/v0.22.0 release: (1) typed LionClient SDK coverage for the new ontology/Ossie HTTP routes plus zero strict tsc errors across core, cli, and repl; (2) interactive visual inspection of governed relations, foreign keys, join paths, semantic search, answerability, inline diagnostics, and Ossie YAML in the REPL Graph Editor; (3) symbolic verification frontiers still open in research/model.json (TLAPS-style inductive invariants, Apalache-style symbolic BMC, directed rewriting, and CDCL SAT with RUP certificates); and (4) out-of-core semi-join pushdown onto paged RelationSpines so multi-relation joins no longer hydrate spilled tables into RAM.

**Decision.** Implemented all four tracks in sequence: (1) added typed searchOntology, checkAnswerable, discoverForeignKeys, findJoinPath, exportOssie, importOssie, quorumCompact, and eval diagnostics to LionClient and fixed all tsc --noEmit errors across core, cli, and repl; (2) built the Ontology & Guardrails tab (packages/repl/src/editor/ontology-tab.tsx) and inline empty-result/fanout diagnostic cards in LiveServerPanel; (3) added proof/invariant and proof/bmc (packages/core/src/logic/bmc.ts), proof/simp (packages/core/src/logic/simp.ts), and proof/sat with 1-UIP CDCL and RUP certificates (packages/core/src/logic/sat.ts), all independently verified by proof/valid?; and (4) replaced single-atom ground lookup in database.ts with full iterative semi-join pushdown (packages/core/src/logic/spine-pushdown.ts) over LsmSpine.

**Consequences.** core, cli, and repl all pass tsc --noEmit with 0 errors; the REPL Ontology UI was verified end-to-end against live lion serve with zero errors; unbounded conservation invariants, bounded model checks, algebraic rewrites, and Pigeonhole Principle UNSAT proofs all carry kernel-verified certificates checked by proof/valid?; out-of-core semi-joins keep hydratedSpines empty across single-hop, equality/in, empty-seed, and 2-hop spilled joins; and all 389 core messages map to 204 rules with 0 unread and 0 to unify.

**Alternatives considered.**

- Require full in-memory hydration on joins over spilled relations and defer symbolic BMC/SAT to an external SMT binary. Lion's core contract is zero-I/O in-memory evaluation with kernel-checkable certificates; implementing symbolic BMC/inductive invariants on top of proveGoal, CDCL RUP SAT and rewriting natively, and iterative semi-join pushdown directly on LsmSpine keeps the entire stack self-contained and verifiable.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `symbolic-verification-frontiers-and-spine-pushdown`: `native-kernel-certified-invariant-bmc-simp-sat-and-spine-semijoin-pushdown`. "Implemented all four tracks in sequence: (1) added typed searchOntology, checkAnswerable, discoverForeignKeys, findJoinPath, exportOssie, importOssie, quorumCompact, and eval diagnostics to LionClient and fixed all tsc --noEmit errors across core, cli, and repl; (2) built the Ontology & Guardrails tab (packages/repl/src/editor/ontology-tab.tsx) and inline empty-result/fanout diagnostic cards in LiveServerPanel; (3) added proof/invariant and proof/bmc (packages/core/src/logic/bmc.ts), proof/simp (packages/core/src/logic/simp.ts), and proof/sat with 1-UIP CDCL and RUP certificates (packages/core/src/logic/sat.ts), all independently verified by proof/valid?; and (4) replaced single-atom ground lookup in database.ts with full iterative semi-join pushdown (packages/core/src/logic/spine-pushdown.ts) over LsmSpine."

<a id="lion-dogfooding-policy-mcp-protocols-lint-spine-agent"></a>

## lion-dogfooding-policy-mcp-protocols-lint-spine-agent

Now: `declarative-lion-rules-for-policy-lint-protocols-mcp-and-agent-memory`.

- 2026-11-29 `lion-dogfooding-policy-mcp-protocols-lint-spine-agent`: `declarative-lion-rules-for-policy-lint-protocols-mcp-and-agent-memory` over `imperative-typescript-policy-and-join-fanout-scripts`: "Implemented all six dogfooding tracks in sequence: (1) added declarative repository policy invariants in policy/repo-invariants.json evaluated via bun run policy (and wired into CI) with kernel-checked why proofs and assuming counterfactual diffs; (2) annotated message-rules.json, research/steps/00-core.json, and history/research/steps/01-frame.src.json with governed ontology metadata and built bun run mcp:repo with a session completion invariant and Apache Ossie YAML export; (3) added executable Lion proofs of Quorum WAL Election Safety, WF election liveness, buffered log refinement, OCC commitWithRetry monotonicity and stale-write BMC detection, LsmSpine Z-set weight conservation, and Z-set rewrite/3-node quorum RUP SAT in packages/core/src/logic/tests/protocol-verification.test.ts; (4) replaced the imperative TypeScript join-fanout detector in packages/core/src/analysis/lint.ts with declarative Lion Datalog rules inside LINT_RULES; (5) built out-of-core LsmSpine reach-map pushdown (hydratedSpines === 0) and declarative Lion loop diff in packages/metrics; and (6) upgraded packages/agent with JournaledDatabase memory, assuming counterfactual preview, and static lion check with RFC 6902 auto-fix." (`lion-dogfooding-policy-mcp-protocols-lint-spine-agent.json`)

<a id="lion-dogfooding-policy-mcp-protocols-lint-spine-agent"></a>

### Dogfooding Lion across repo policy, workspace MCP brain, core protocol proofs, declarative join-fanout lint, LsmSpine reach-map, and agent memory

Recorded 2026-11-29 in `history/notes/lion-dogfooding-policy-mcp-protocols-lint-spine-agent.json`.

**Context.** Lion already powers its project record, message-rule audit, research graph, test-reach picker, bare-list lint, and terminal agent UI, yet six major engineering surfaces still used ad-hoc imperative TypeScript or lacked Lion's newest features: repository architecture/release invariants, governed ontology metadata across internal Lion models plus a live workspace MCP brain, formal proofs of Lion's own Quorum WAL/OCC/LsmSpine protocols, the ~350-line TypeScript join-fanout detector in packages/core/src/analysis/lint.ts, out-of-core LsmSpine semi-join pushdown for reach maps and loop diffs, and journaled memory / lion check / assuming previews inside packages/agent.

**Decision.** Implemented all six dogfooding tracks in sequence: (1) added declarative repository policy invariants in policy/repo-invariants.json evaluated via bun run policy (and wired into CI) with kernel-checked why proofs and assuming counterfactual diffs; (2) annotated message-rules.json, research/steps/00-core.json, and history/research/steps/01-frame.src.json with governed ontology metadata and built bun run mcp:repo with a session completion invariant and Apache Ossie YAML export; (3) added executable Lion proofs of Quorum WAL Election Safety, WF election liveness, buffered log refinement, OCC commitWithRetry monotonicity and stale-write BMC detection, LsmSpine Z-set weight conservation, and Z-set rewrite/3-node quorum RUP SAT in packages/core/src/logic/tests/protocol-verification.test.ts; (4) replaced the imperative TypeScript join-fanout detector in packages/core/src/analysis/lint.ts with declarative Lion Datalog rules inside LINT_RULES; (5) built out-of-core LsmSpine reach-map pushdown (hydratedSpines === 0) and declarative Lion loop diff in packages/metrics; and (6) upgraded packages/agent with JournaledDatabase memory, assuming counterfactual preview, and static lion check with RFC 6902 auto-fix.

**Consequences.** Replacing imperative join-fanout detection with declarative Lion rules removed 18 functions, 93 paths through functions, and 99 nesting-weighted decisions from @lionlang/core while preserving exact parity across all 1,165 programs checked by bun run variants and keeping hardest function complexity at 17; bun run policy verifies 2,256 live repository facts with 0 violations; core engine protocols carry kernel-verified proof/valid? certificates; and packages/metrics, packages/agent, and internal Lion models now exercise Lion's own ontology, MCP, Ossie, LsmSpine pushdown, and journaled memory end to end.

**Alternatives considered.**

- Keep join-fanout detection and repository policy checks as imperative TypeScript scripts separate from Lion's own logic engine. Expressing both as declarative Lion rules reduces @lionlang/core complexity, gives every violation a kernel-checkable why derivation, and continuously stress-tests Lion's real-world ergonomics on its own codebase.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `lion-dogfooding-policy-mcp-protocols-lint-spine-agent`: `declarative-lion-rules-for-policy-lint-protocols-mcp-and-agent-memory`. "Implemented all six dogfooding tracks in sequence: (1) added declarative repository policy invariants in policy/repo-invariants.json evaluated via bun run policy (and wired into CI) with kernel-checked why proofs and assuming counterfactual diffs; (2) annotated message-rules.json, research/steps/00-core.json, and history/research/steps/01-frame.src.json with governed ontology metadata and built bun run mcp:repo with a session completion invariant and Apache Ossie YAML export; (3) added executable Lion proofs of Quorum WAL Election Safety, WF election liveness, buffered log refinement, OCC commitWithRetry monotonicity and stale-write BMC detection, LsmSpine Z-set weight conservation, and Z-set rewrite/3-node quorum RUP SAT in packages/core/src/logic/tests/protocol-verification.test.ts; (4) replaced the imperative TypeScript join-fanout detector in packages/core/src/analysis/lint.ts with declarative Lion Datalog rules inside LINT_RULES; (5) built out-of-core LsmSpine reach-map pushdown (hydratedSpines === 0) and declarative Lion loop diff in packages/metrics; and (6) upgraded packages/agent with JournaledDatabase memory, assuming counterfactual preview, and static lion check with RFC 6902 auto-fix."

<a id="dpllt-smt-strict-typecheck-docs-gates-disk-spine"></a>

## dpllt-smt-strict-typecheck-docs-gates-disk-spine

Now: `native-dpllt-smt-precommit-typecheck-and-static-docs-coverage-gates`.

- 2026-11-29 `dpllt-smt-strict-typecheck-docs-gates-disk-spine`: `native-dpllt-smt-precommit-typecheck-and-static-docs-coverage-gates` over `ci-only-typecheck-and-unverified-docs-coverage`: "Fixed all four in sequence: (1) added @lionlang/core workspace dependency to @lionlang/metrics, migrated metrics imports and scaling.ts to pass 14/14 turbo typecheck tasks, and added bun run typecheck, bun run policy, and bun run --cwd packages/site-runtime docs --check to .husky/pre-commit and CI; (2) authored runnable website guides (verify-protocols.html, govern-ontologies.html, releases.html), documented missing CLI commands and MCP tools (diff, schema, ossie, lion_schema, lion_search, lion_answerable) in cli.html, and statically enforced special forms, stdlib functions, relation options, CLI subcommands, MCP tools, and every shipped release version in both build-docs.ts and policy/repo-invariants.json; (3) persisted the LsmSpine reach index to out/reach/spine/ via FsObjectStore + saveSpineToObjectStore/loadSpineFromObjectStore (cold-loading with hydratedSpines === 0) and added .mcp.json pointing to bun run mcp:repo; and (4) implemented packages/core/src/logic/smt.ts (proof/smt) combining 1-UIP CDCL SAT, exact LIA/LRA arithmetic, multivariate polynomial cancellation and sum-of-squares (sos) certificates, and EUF congruence closure with Nelson-Oppen equality sharing, wired dpll-t and sos into proof/valid?, and connected DPLL(T) fallback into proof/invariant and proof/bmc." (`dpllt-smt-strict-typecheck-docs-gates-disk-spine.json`)

<a id="dpllt-smt-strict-typecheck-docs-gates-disk-spine"></a>

### Native DPLL(T) SMT solver, nonlinear inductive invariants, pre-commit typecheck/docs gates, and persistent on-disk LsmSpine reach map

Recorded 2026-11-29 in `history/notes/dpllt-smt-strict-typecheck-docs-gates-disk-spine.json`.

**Context.** After shipping the six Lion dogfooding tracks, four gaps remained: (1) @lionlang/metrics failed bun run typecheck in CI because scaling.ts and the new dogfood modules imported relative ../core/src paths instead of @lionlang/core/* and .husky/pre-commit did not run typecheck or docs coverage gates; (2) website docs lacked dedicated runnable how-to guides for the 0.23 verification provers, governed ontologies, and release versions, and build-docs.ts did not statically enforce CLI subcommand, MCP tool, relation option, or release-version example coverage; (3) bun run affected --spine rebuilt the LsmSpine in RAM rather than cold-loading persisted Prolly blocks from disk, and the repo lacked .mcp.json wiring for bun run mcp:repo; and (4) proof/invariant and proof/bmc lacked a unified lazy DPLL(T) theory-combination solver for disjunctive arithmetic, Nelson-Oppen LIA+EUF equality sharing, and nonlinear polynomial sum-of-squares invariants.

**Decision.** Fixed all four in sequence: (1) added @lionlang/core workspace dependency to @lionlang/metrics, migrated metrics imports and scaling.ts to pass 14/14 turbo typecheck tasks, and added bun run typecheck, bun run policy, and bun run --cwd packages/site-runtime docs --check to .husky/pre-commit and CI; (2) authored runnable website guides (verify-protocols.html, govern-ontologies.html, releases.html), documented missing CLI commands and MCP tools (diff, schema, ossie, lion_schema, lion_search, lion_answerable) in cli.html, and statically enforced special forms, stdlib functions, relation options, CLI subcommands, MCP tools, and every shipped release version in both build-docs.ts and policy/repo-invariants.json; (3) persisted the LsmSpine reach index to out/reach/spine/ via FsObjectStore + saveSpineToObjectStore/loadSpineFromObjectStore (cold-loading with hydratedSpines === 0) and added .mcp.json pointing to bun run mcp:repo; and (4) implemented packages/core/src/logic/smt.ts (proof/smt) combining 1-UIP CDCL SAT, exact LIA/LRA arithmetic, multivariate polynomial cancellation and sum-of-squares (sos) certificates, and EUF congruence closure with Nelson-Oppen equality sharing, wired dpll-t and sos into proof/valid?, and connected DPLL(T) fallback into proof/invariant and proof/bmc.

**Consequences.** Failing typecheck, repo policy violations, or undocumented features/CLI commands/MCP tools/releases are now statically blocked at commit time and in CI; every shipped @lionlang/core and @lionlang/cli release has a runnable website example; cold-start out-of-core LsmSpine reach queries execute with hydratedSpines === 0; proof/smt and nonlinear proof/invariant (such as x^2 + y^2 >= 0) produce independent kernel-verified dpll-t certificates; hardest function complexity remains 17; and all 390 core messages map to 204 rules with 0 unread and 0 to unify.

**Alternatives considered.**

- Leave typecheck and docs coverage as CI-only checks and keep DPLL(T) theory combination outside @lionlang/core. Enforcing typecheck, policy, and runnable docs coverage in .husky/pre-commit prevents red pushes before commit, and implementing native DPLL(T) directly over sat.ts, solver.ts, polynomial.ts, and euf.ts preserves Lion's zero-I/O in-memory contract with kernel-checked certificates.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `dpllt-smt-strict-typecheck-docs-gates-disk-spine`: `native-dpllt-smt-precommit-typecheck-and-static-docs-coverage-gates`. "Fixed all four in sequence: (1) added @lionlang/core workspace dependency to @lionlang/metrics, migrated metrics imports and scaling.ts to pass 14/14 turbo typecheck tasks, and added bun run typecheck, bun run policy, and bun run --cwd packages/site-runtime docs --check to .husky/pre-commit and CI; (2) authored runnable website guides (verify-protocols.html, govern-ontologies.html, releases.html), documented missing CLI commands and MCP tools (diff, schema, ossie, lion_schema, lion_search, lion_answerable) in cli.html, and statically enforced special forms, stdlib functions, relation options, CLI subcommands, MCP tools, and every shipped release version in both build-docs.ts and policy/repo-invariants.json; (3) persisted the LsmSpine reach index to out/reach/spine/ via FsObjectStore + saveSpineToObjectStore/loadSpineFromObjectStore (cold-loading with hydratedSpines === 0) and added .mcp.json pointing to bun run mcp:repo; and (4) implemented packages/core/src/logic/smt.ts (proof/smt) combining 1-UIP CDCL SAT, exact LIA/LRA arithmetic, multivariate polynomial cancellation and sum-of-squares (sos) certificates, and EUF congruence closure with Nelson-Oppen equality sharing, wired dpll-t and sos into proof/valid?, and connected DPLL(T) fallback into proof/invariant and proof/bmc."

<a id="smt-arrays-kinduction-proof-inspector-policy-ceiling"></a>

## smt-arrays-kinduction-proof-inspector-policy-ceiling

Now: `kernel-checked-arrays-kinduction-proof-inspector-and-complexity-policy-gate`.

- 2026-11-29 `smt-arrays-kinduction-proof-inspector-policy-ceiling`: `kernel-checked-arrays-kinduction-proof-inspector-and-complexity-policy-gate` over `manual-array-encoding-and-unverified-complexity-drift`: "Implemented all five cleanly and cut @lionlang/core@0.24.0 and @lionlang/cli@0.23.0: (1) unified quoted_term and exists-binder rules in packages/core/src/analysis/lint.ts, eliminating false positives across all 1,182 repo programs; (2) added McCarthy Read-over-Write array/record axioms with kernel-checked array-axiom certificates, distinct literal collision refutation, and bidirectional Nelson-Oppen (LIA <-> EUF) in packages/core/src/logic/smt.ts, plus incremental k-induction with kernel-checked k-induction certificates in packages/core/src/logic/bmc.ts and proof.ts; (3) added packages/metrics/suites/smt-comp (4 tasks) and packages/metrics/suites/ontology (3 tasks), bringing capability corpus coverage to 79/79; (4) built the interactive Proof & SMT Inspector (packages/repl/src/editor/proof-inspector.tsx) with independent verifyProof badges, DPLL(T) lemma cards, step-by-step counterexample trace navigation, and one-click proof presets; and (5) added core-complexity-ceiling (<= 17) and unread-message-rule invariants to policy/repo-invariants.json and packages/metrics/src/policy.ts." (`smt-arrays-kinduction-proof-inspector-policy-ceiling.json`)

<a id="smt-arrays-kinduction-proof-inspector-policy-ceiling"></a>

### Theory of Arrays & Records in DPLL(T), automated k-induction, SMT-COMP/ontology suites, REPL Proof Inspector, and complexity/message-rule policy gates

Recorded 2026-11-29 in `history/notes/smt-arrays-kinduction-proof-inspector-policy-ceiling.json`.

**Context.** After shipping native DPLL(T) SMT and strict docs/typecheck gates, five follow-up improvements remained: (1) bun run variants surfaced two false positives from list_written_as_call on exists-quantified uninterpreted calls in research/probes/ln-congruence.json because lint.ts did not mark exists-listed variables as bound or factor out quoted_term; (2) proof/smt lacked McCarthy's Theory of Arrays (select/store) and Record updates (object/get/object/set) with reverse Nelson-Oppen (EUF -> LIA) equality sharing, and proof/invariant lacked automated k-induction for non-1-inductive pipelines; (3) packages/metrics/suites lacked SMT-COMP and governed-ontology capability suites; (4) @lionlang/repl rendered proof/smt, proof/invariant, and proof/bmc results only as raw JSON; and (5) policy/repo-invariants.json did not yet statically enforce @lionlang/core's cyclomatic complexity ceiling (<= 17) or zero unread message rules.

**Decision.** Implemented all five cleanly and cut @lionlang/core@0.24.0 and @lionlang/cli@0.23.0: (1) unified quoted_term and exists-binder rules in packages/core/src/analysis/lint.ts, eliminating false positives across all 1,182 repo programs; (2) added McCarthy Read-over-Write array/record axioms with kernel-checked array-axiom certificates, distinct literal collision refutation, and bidirectional Nelson-Oppen (LIA <-> EUF) in packages/core/src/logic/smt.ts, plus incremental k-induction with kernel-checked k-induction certificates in packages/core/src/logic/bmc.ts and proof.ts; (3) added packages/metrics/suites/smt-comp (4 tasks) and packages/metrics/suites/ontology (3 tasks), bringing capability corpus coverage to 79/79; (4) built the interactive Proof & SMT Inspector (packages/repl/src/editor/proof-inspector.tsx) with independent verifyProof badges, DPLL(T) lemma cards, step-by-step counterexample trace navigation, and one-click proof presets; and (5) added core-complexity-ceiling (<= 17) and unread-message-rule invariants to policy/repo-invariants.json and packages/metrics/src/policy.ts.

**Consequences.** Lion now decides QF_AUFLIA, QF_UFLIA, QF_NRA SOS, and k-induction proofs with 100% independent kernel verification in proof/valid?; bun run variants reports zero false positives across 1,182 programs; capability passes 79/79 tasks across 6 suites; @lionlang/repl visually inspects proofs and counterexample traces; and Lion's own declarative policy gate statically blocks complexity ceiling regressions (> 17) and unread core error messages at commit time.

**Alternatives considered.**

- Require users to manually strengthen non-1-inductive invariants and encode array axioms by hand in SMT formulas. Automated k-induction and McCarthy Read-over-Write instantiation with independent array-axiom and k-induction certificates remove manual boilerplate while keeping Lion's trusted kernel tiny and solver-independent.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `smt-arrays-kinduction-proof-inspector-policy-ceiling`: `kernel-checked-arrays-kinduction-proof-inspector-and-complexity-policy-gate`. "Implemented all five cleanly and cut @lionlang/core@0.24.0 and @lionlang/cli@0.23.0: (1) unified quoted_term and exists-binder rules in packages/core/src/analysis/lint.ts, eliminating false positives across all 1,182 repo programs; (2) added McCarthy Read-over-Write array/record axioms with kernel-checked array-axiom certificates, distinct literal collision refutation, and bidirectional Nelson-Oppen (LIA <-> EUF) in packages/core/src/logic/smt.ts, plus incremental k-induction with kernel-checked k-induction certificates in packages/core/src/logic/bmc.ts and proof.ts; (3) added packages/metrics/suites/smt-comp (4 tasks) and packages/metrics/suites/ontology (3 tasks), bringing capability corpus coverage to 79/79; (4) built the interactive Proof & SMT Inspector (packages/repl/src/editor/proof-inspector.tsx) with independent verifyProof badges, DPLL(T) lemma cards, step-by-step counterexample trace navigation, and one-click proof presets; and (5) added core-complexity-ceiling (<= 17) and unread-message-rule invariants to policy/repo-invariants.json and packages/metrics/src/policy.ts."

<a id="smt-forall-pdr-complexity-14-and-public-ui-artifacts"></a>

## smt-forall-pdr-complexity-14-and-public-ui-artifacts

Now: `forall-ematching-pdr-strengthening-ceiling-14-and-standalone-lion-ui-artifacts`.

- 2026-11-29 `smt-forall-pdr-complexity-14-and-public-ui-artifacts`: `forall-ematching-pdr-strengthening-ceiling-14-and-standalone-lion-ui-artifacts` over `separate-ui-dsl-and-manual-invariant-strengthening`: "Implemented five coordinated upgrades: (1) added trigger-guided forall E-matching with kernel-verified forall-inst certificates in packages/core/src/logic/smt.ts and proof.ts, plus CTI-guided PDR-lite automatic invariant strengthening (strengthen: true) in packages/core/src/logic/bmc.ts; (2) refactored all 31 functions over complexity 14 across @lionlang/core and tightened complexity_ceiling in policy/repo-invariants.json from 17 to 14; (3) expanded @lionlang/ui from 25 to 35 elements (adding accordion, checkbox, graph, hero, kv, link, list, split, tabs, textarea) with record-row table unpacking and XSS-safe rendering, plus pure buildPublicArtifactHtml (@lionlang/ui/artifact) and mountLionArtifact (@lionlang/ui/browser-runtime); (4) added the lion artifact CLI subcommand to package any Lion JSON program into an offline single-file public HTML artifact; and (5) shipped three flagship Omnigraph/Graph-as-Code examples in packages/examples/, pre-built public artifacts in docs/artifacts/*.html, an interactive Lion Playground & Artifact Studio in docs/playground.html, and updated runnable docs guides." (`smt-forall-pdr-complexity-14-and-public-ui-artifacts.json`)

<a id="smt-forall-pdr-complexity-14-and-public-ui-artifacts"></a>

### SMT forall E-matching, CTI-guided PDR-lite invariant strengthening, complexity ceiling 14, and standalone public Lion UI artifacts

Recorded 2026-11-29 in `history/notes/smt-forall-pdr-complexity-14-and-public-ui-artifacts.json`.

**Context.** To push Lion's formal verification and Graph-as-Code UI capabilities further in one cohesive step: (1) proof/smt lacked universal quantifier (forall) E-matching with kernel-checked instantiation certificates, and proof/invariant required users to manually supply auxiliary lemmas (such as x >= 0) when a safety property was not inductive on its own; (2) @lionlang/core still had 31 functions between cyclomatic complexity 15 and 17; and (3) users wanted to build and publicly share standalone interactive Graph-as-Code web apps whose entire UI, schema, counterfactual assuming branches, and formal proofs are authored and executed by Lion.

**Decision.** Implemented five coordinated upgrades: (1) added trigger-guided forall E-matching with kernel-verified forall-inst certificates in packages/core/src/logic/smt.ts and proof.ts, plus CTI-guided PDR-lite automatic invariant strengthening (strengthen: true) in packages/core/src/logic/bmc.ts; (2) refactored all 31 functions over complexity 14 across @lionlang/core and tightened complexity_ceiling in policy/repo-invariants.json from 17 to 14; (3) expanded @lionlang/ui from 25 to 35 elements (adding accordion, checkbox, graph, hero, kv, link, list, split, tabs, textarea) with record-row table unpacking and XSS-safe rendering, plus pure buildPublicArtifactHtml (@lionlang/ui/artifact) and mountLionArtifact (@lionlang/ui/browser-runtime); (4) added the lion artifact CLI subcommand to package any Lion JSON program into an offline single-file public HTML artifact; and (5) shipped three flagship Omnigraph/Graph-as-Code examples in packages/examples/, pre-built public artifacts in docs/artifacts/*.html, an interactive Lion Playground & Artifact Studio in docs/playground.html, and updated runnable docs guides.

**Consequences.** Lion proves quantified axioms and auto-strengthened inductive invariants with zero growth in trusted kernel assumptions; @lionlang/core's hardest function ceiling is now statically enforced at <= 14 by policy/repo-invariants.json; and any Lion JSON program can be edited in docs/playground.html, shared via URL hash, or exported via lion artifact as a standalone interactive HTML page with 35 UI primitives.

**Alternatives considered.**

- Introduce a separate frontend framework or template DSL for public Lion UI artifacts. Expressing schema, Datalog rules, counterfactual assuming branches, formal proofs, and all 35 UI elements inside one JSON-Lisp program keeps Graph-as-Code unified, zero-backend, and verifiable in pure Lion.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `smt-forall-pdr-complexity-14-and-public-ui-artifacts`: `forall-ematching-pdr-strengthening-ceiling-14-and-standalone-lion-ui-artifacts`. "Implemented five coordinated upgrades: (1) added trigger-guided forall E-matching with kernel-verified forall-inst certificates in packages/core/src/logic/smt.ts and proof.ts, plus CTI-guided PDR-lite automatic invariant strengthening (strengthen: true) in packages/core/src/logic/bmc.ts; (2) refactored all 31 functions over complexity 14 across @lionlang/core and tightened complexity_ceiling in policy/repo-invariants.json from 17 to 14; (3) expanded @lionlang/ui from 25 to 35 elements (adding accordion, checkbox, graph, hero, kv, link, list, split, tabs, textarea) with record-row table unpacking and XSS-safe rendering, plus pure buildPublicArtifactHtml (@lionlang/ui/artifact) and mountLionArtifact (@lionlang/ui/browser-runtime); (4) added the lion artifact CLI subcommand to package any Lion JSON program into an offline single-file public HTML artifact; and (5) shipped three flagship Omnigraph/Graph-as-Code examples in packages/examples/, pre-built public artifacts in docs/artifacts/*.html, an interactive Lion Playground & Artifact Studio in docs/playground.html, and updated runnable docs guides."

<a id="lean-tla-wave2-verification-engine"></a>

## lean-tla-wave2-verification-engine

Now: `in-memory-kernel-checked-lean-tla-wave2`.

- 2026-11-30 `lean-tla-wave2-verification-engine`: `in-memory-kernel-checked-lean-tla-wave2` over `external-z3-or-tlc-binaries`, `unchecked-heuristic-verifiers`: "added frame-based IC3/PDR with Farkas interpolation (pdr.ts), symbolic ranking liveness and symbolic unbounded refinement (symbolic-temporal.ts), Lean-style proof/calc (calc.ts), conditional/certified proof/simp (simp.ts), SMT bit-vectors/ADTs/extensionality/Skolemization/E-graph E-matching (smt-theories.ts), general LTL Büchi model checking (ltl.ts), and runtime/WAL trace validation proof/trace (trace.ts)." (`lean-tla-wave2.json`)

<a id="lean-tla-wave2"></a>

### Lean 4 & TLA+ Wave 2: kernel claim binding, LRAT SAT, SMT bit-vectors/ADTs/extensionality, IC3/PDR with Farkas interpolation, symbolic ranking liveness, general LTL, proof/calc, and proof/trace

Recorded 2026-11-30 in `history/notes/lean-tla-wave2.json`.

**Context.** Following Lion's initial Lean 4 and TLA+ waves (v0.22-v0.25), an audit of the proof engine identified five remaining frontiers: (1) soundness and end-to-end claim-binding gaps in proof/sat (decision-limit returning sat: true), EUF rewrite replay, DPLL(T) atom/axiom binding, composite invariant/BMC/refinement certificates, and TLC's symmetry+liveness soundness rule; (2) missing named action/invariant attribution, two-state action properties, trace invariants, and deadlock freedom in proof/invariant and proof/bmc; (3) upgrading 4-round template strengthening to frame-based IC3/PDR with Farkas interpolation, adding unbounded symbolic ranking liveness (variant) and Lean-style proof/calc chains; (4) conditional and certified proof/simp rules plus SMT bit-vectors, ADTs, array extensionality, Skolemization, and E-graph-modulo forall E-matching; and (5) general LTL model checking (<>[], []<>, U, W) and concrete/WAL trace validation (proof/trace).

**Decision.** Implemented all five waves across @lionlang/core while keeping every function at or below the cyclomatic complexity ceiling of 14: upgraded sat.ts to two-watched-literals, VSIDS, phase saving, Luby restarts, LRAT-hinted RUP certificates, and sound unknown results on decision-limit; hardened EUF rewrite replay, DPLL(T) atom/axiom binding, composite invariant/BMC/refinement claim verification, and rejected symmetry+liveness in proof/liveness; added named actions/invariant attribution, actionProperty, traceInvariant, and enabled/deadlockFree checks to bmc.ts and temporal.ts; added frame-based IC3/PDR with Farkas interpolation (pdr.ts), symbolic ranking liveness and symbolic unbounded refinement (symbolic-temporal.ts), Lean-style proof/calc (calc.ts), conditional/certified proof/simp (simp.ts), SMT bit-vectors/ADTs/extensionality/Skolemization/E-graph E-matching (smt-theories.ts), general LTL Büchi model checking (ltl.ts), and runtime/WAL trace validation proof/trace (trace.ts).

**Consequences.** Lion closes the remaining practical gap with Lean 4 and TLA+ (TLC, Apalache, TLAPS) inside its zero-I/O JSON Lisp and tiny proof kernel, adding proof/calc and proof/trace to the standard library, enforcing TLC's safety-only symmetry soundness rule, and verifying bit-vector, ADT, array-extensionality, LTL, symbolic-refinement, ranking-liveness, PDR, and trace certificates through proof/valid?.

**Alternatives considered.**

- Shell out to external Lean 4, Z3, or TLC binaries. Violates Lion's core requirement that every program evaluate entirely in memory (including browser Web Workers) with zero external solver dependencies and a small self-contained proof kernel.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `lean-tla-wave2-verification-engine`: `in-memory-kernel-checked-lean-tla-wave2`. "added frame-based IC3/PDR with Farkas interpolation (pdr.ts), symbolic ranking liveness and symbolic unbounded refinement (symbolic-temporal.ts), Lean-style proof/calc (calc.ts), conditional/certified proof/simp (simp.ts), SMT bit-vectors/ADTs/extensionality/Skolemization/E-graph E-matching (smt-theories.ts), general LTL Büchi model checking (ltl.ts), and runtime/WAL trace validation proof/trace (trace.ts)."

<a id="docs-source-format"></a>

## docs-source-format

Now: `lion-programs-diataxis`.

- 2026-11-30 `docs-source-format`: `lion-programs-diataxis` over `hand-edited-html-and-markdown`: "All Lion documentation is authored as Lion programs in docs-model/ organized under the Diátaxis framework (Tutorials, How-to guides, Reference, Explanation)." (`lion-diataxis-docs.json`)

<a id="lion-diataxis-docs"></a>

### Author all Lion documentation as Lion programs under Diátaxis in docs-model/

Recorded 2026-11-30 in `history/notes/lion-diataxis-docs.json`.

**Context.** Lion's documentation previously lived in hand-edited HTML fragments under packages/site-runtime/content/ and hand-edited Markdown files (README.md, AGENTS.md, CLAUDE.md, and guidelines/*.md). Keeping every surface synchronized across new language features, releases, and Diátaxis quadrants required manual edits in multiple files, and Markdown could not compute live metrics or embed @lionlang/ui components directly.

**Decision.** All Lion documentation is authored as Lion programs in docs-model/ organized under the Diátaxis framework (Tutorials, How-to guides, Reference, Explanation). docs-model/schema.json defines the Diátaxis ontology and Datalog violation rules (doc_violation) enforcing non-empty pages, example coverage for special forms, stdlib functions, and form options, Reference coverage for all symbols, CLI commands, MCP tools, and HTTP routes, and release coverage. docs-model/render-repo.json computes README.md, AGENTS.md, CLAUDE.md, and guidelines/*.md from Lion facts, while bun run docs evaluates every live example and @lionlang/ui widget block to emit docs/docs.html, docs/llms.txt, docs/llms-full.txt, README.md, packages/core/README.md, AGENTS.md, CLAUDE.md, and guidelines/*.md. Legacy packages/site-runtime/content/ HTML fragments are removed.

**Consequences.** Every documentation artifact—both the interactive website and repository Markdown files—is generated from one Lion database checked by Lion Datalog rules on every build and in CI. Docs pages can embed live @lionlang/ui components (such as live Diátaxis corpus metrics and live proof/calc / proof/smt certificate cards) computed directly by Lion. Running docs-model Datalog checks immediately surfaced two previously undocumented Reference form options (define persist and retract where) and verified Wave 2 proof docs and a new proof-kernel-and-solvers Explanation page.

**Alternatives considered.**

- Keep Markdown and HTML fragments hand-edited. Requires manual synchronization across site pages, README, AGENTS.md, CLAUDE.md, and guidelines, cannot embed live @lionlang/ui widgets, and misses dogfooding Lion's logic and evaluation layers.
- Migrate only site pages and leave AGENTS.md and guidelines in hand-edited Markdown. Leaves two separate documentation systems with divergent rules and manual index maintenance between guidelines/ and AGENTS.md.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `docs-source-format`: `lion-programs-diataxis`. "All Lion documentation is authored as Lion programs in docs-model/ organized under the Diátaxis framework (Tutorials, How-to guides, Reference, Explanation)."
- Stated, not checked by running Lion: `lion-diataxis-docs-model` exists. "docs-model/schema.json defines the Diátaxis ontology and Datalog violation rules (doc_violation) enforcing non-empty pages, example coverage for special forms, stdlib functions, and form options, Reference coverage for all symbols, CLI commands, MCP tools, and HTTP routes, and release coverage."
- Stated, not checked by running Lion: `lion-ui-docs-blocks` exists. "docs-model/render-repo.json computes README.md, AGENTS.md, CLAUDE.md, and guidelines/*.md from Lion facts, while bun run docs evaluates every live example and @lionlang/ui widget block to emit docs/docs.html, docs/llms.txt, docs/llms-full.txt, README.md, packages/core/README.md, AGENTS.md, CLAUDE.md, and guidelines/*.md."
- Stated, not checked by running Lion: `proof-kernel-and-solvers-explanation` exists. "Running docs-model Datalog checks immediately surfaced two previously undocumented Reference form options (define persist and retract where) and verified Wave 2 proof docs and a new proof-kernel-and-solvers Explanation page."

<a id="verified-lion-to-typescript-self-hosting"></a>

## verified-lion-to-typescript-self-hosting

Now: `lion-specs-proved-with-proof-valid-and-self-hosted-ts-compiler`.

- 2026-11-30 `verified-lion-to-typescript-self-hosting`: `lion-specs-proved-with-proof-valid-and-self-hosted-ts-compiler` over `hand-written-unverified-kernel-typescript`, `reverse-extracting-semantics-from-typescript`: "Fixed all five kernel/Prolly soundness gaps with property tests, enforced a pure-kernel-boundary rule in policy/repo-invariants.json, built a verified Lion-to-TypeScript compiler (`bun run extract`) that refuses codegen unless every declared theorem proves and passes `proof/valid?`, migrated 13 core modules (`exact-math`, `certificate-kernel`, `calc-ops`, `calc-kernel`, `proof-kernel`, `trace-kernel`, `ltl-kernel`, `euf-kernel`, `polynomial-ops`, `quorum-core`, `autofix-patch`, `lion-meta-eval`, and `lion-compiler`, 61 kernel-checked theorems total) into `specs/*.lion.json`, and self-hosted the compiler itself with an exact byte-for-byte Stage 1 === Stage 2 bootstrap fixed point (`bun run extract --bootstrap`)." (`self-hosting-verified-kernel.json`)

<a id="self-hosting-verified-kernel"></a>

### Proof-kernel soundness hardening, verified Lion-to-TypeScript extraction, and self-hosted compiler bootstrap

Recorded 2026-11-30 in `history/notes/self-hosting-verified-kernel.json`.

**Context.** Formal auditing of Lion's proof kernel and solver pipeline revealed five soundness gaps (BMC SMT fallback defaulting reals to integer sort, tightened/split certificates omitting variable sorts, forged 0 > 0 DPLL(T) theory conflict certificates and unbound lemma certificates, ensureKernelProof masking invalid proofs, and Prolly snapshot closure drift on custom-merge relations). At the same time, formally verifying Lion's own implementation requires inverting the arrow: specifying core kernels in Lion, proving their invariants with proof/valid?, and compiling verified specs into TypeScript.

**Decision.** Fixed all five kernel/Prolly soundness gaps with property tests, enforced a pure-kernel-boundary rule in policy/repo-invariants.json, built a verified Lion-to-TypeScript compiler (`bun run extract`) that refuses codegen unless every declared theorem proves and passes `proof/valid?`, migrated 13 core modules (`exact-math`, `certificate-kernel`, `calc-ops`, `calc-kernel`, `proof-kernel`, `trace-kernel`, `ltl-kernel`, `euf-kernel`, `polynomial-ops`, `quorum-core`, `autofix-patch`, `lion-meta-eval`, and `lion-compiler`, 61 kernel-checked theorems total) into `specs/*.lion.json`, and self-hosted the compiler itself with an exact byte-for-byte Stage 1 === Stage 2 bootstrap fixed point (`bun run extract --bootstrap`).

**Consequences.** Every proof accepted by Lion's trusted kernel now enforces integer sorts on Chvatal-Gomory tightening and dichotomy splits, rejects forged DPLL(T) theory conflict certificates and masked kernel proofs, and checks calc, trace, induction, lemma, cases, exact rational arithmetic, and RFC 6902 patch kernels generated directly from verified Lion specifications. The self-hosted `lion-compiler.ts` reproduces itself identically (86,641 bytes) and matches Stage 0 across all 13 specs.

**Alternatives considered.**

- Attempt to extract Lion semantics backwards from 61,871 lines of hand-written TypeScript and Effect v4. Extracting sound semantics from arbitrary Effect v4 TypeScript is brittle and unverified; authoring core kernels directly in Lion, proving their theorems with `proof/valid?`, and generating strict zero-I/O TypeScript guarantees spec-to-implementation correspondence by construction.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `verified-lion-to-typescript-self-hosting`: `lion-specs-proved-with-proof-valid-and-self-hosted-ts-compiler`. "Fixed all five kernel/Prolly soundness gaps with property tests, enforced a pure-kernel-boundary rule in policy/repo-invariants.json, built a verified Lion-to-TypeScript compiler (`bun run extract`) that refuses codegen unless every declared theorem proves and passes `proof/valid?`, migrated 13 core modules (`exact-math`, `certificate-kernel`, `calc-ops`, `calc-kernel`, `proof-kernel`, `trace-kernel`, `ltl-kernel`, `euf-kernel`, `polynomial-ops`, `quorum-core`, `autofix-patch`, `lion-meta-eval`, and `lion-compiler`, 61 kernel-checked theorems total) into `specs/*.lion.json`, and self-hosted the compiler itself with an exact byte-for-byte Stage 1 === Stage 2 bootstrap fixed point (`bun run extract --bootstrap`)."

<a id="conjunction-cases-proofs-and-full-verified-proof-kernel"></a>

## conjunction-cases-proofs-and-full-verified-proof-kernel

Now: `prove-top-level-conjunctions-into-cases-and-extract-remaining-5-proof-kernels`.

- 2026-11-30 `conjunction-cases-proofs-and-full-verified-proof-kernel`: `prove-top-level-conjunctions-into-cases-and-extract-remaining-5-proof-kernels` over `leave-sat-smt-temporal-simp-calm-kernels-hand-written`, `work-around-uncheckable-conjunction-proofs-per-spec`: "Added `proveConjunction` in `packages/core/src/logic/proof.ts` so top-level conjunction goals assemble kernel-verifiable `{ kind: "cases", cases: [...] }` certificates when every conjunct proves and passes `proof/valid?`; fixed `dynamicTypes` return-coercion in both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` to preserve TypeScript `value is T` type predicates; and specified, formally verified, extracted, and wired five new zero-I/O kernel modules (`sat-kernel`, `smt-theory-kernel`, `temporal-kernel`, `simp-kernel`, and `calm-kernel`), bringing the verified self-hosted suite to 18 specs and 78 kernel-checked theorems while maintaining an exact byte-for-byte Stage 1 === Stage 2 bootstrap fixed point (86,925 bytes)." (`complete-verified-proof-kernel.json`)

<a id="complete-verified-proof-kernel"></a>

### Conjunction proof certificates and five additional verified Lion-to-TypeScript proof-kernel modules

Recorded 2026-11-30 in `history/notes/complete-verified-proof-kernel.json`.

**Context.** Milestone 1 established the self-hosted Lion-to-TypeScript compiler and 13 verified specs (61 theorems), leaving five remaining proof-kernel and static-analysis components hand-written in TypeScript: SAT RUP/CNF shape & clause-status classification, SMT theory axiom checkers (ADT disjointness/injectivity/acyclicity, McCarthy Read-over-Write arrays, array extensionality, bounded forall instantiation), TLA+ symbolic liveness & refinement accounting, term-rewriting pattern instantiation & structural path navigation/replacement (`proof/simp`), and CALM join-semilattice & coordination-point classification. Writing universally quantified conjunction theorems for those specs also exposed a prover gap where `proof/prove` on top-level `and` goals returned uncheckable `{ check: ... }` leaves instead of splitting into kernel-valid `{ kind: "cases", cases: [...] }` certificates.

**Decision.** Added `proveConjunction` in `packages/core/src/logic/proof.ts` so top-level conjunction goals assemble kernel-verifiable `{ kind: "cases", cases: [...] }` certificates when every conjunct proves and passes `proof/valid?`; fixed `dynamicTypes` return-coercion in both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` to preserve TypeScript `value is T` type predicates; and specified, formally verified, extracted, and wired five new zero-I/O kernel modules (`sat-kernel`, `smt-theory-kernel`, `temporal-kernel`, `simp-kernel`, and `calm-kernel`), bringing the verified self-hosted suite to 18 specs and 78 kernel-checked theorems while maintaining an exact byte-for-byte Stage 1 === Stage 2 bootstrap fixed point (86,925 bytes).

**Consequences.** All remaining SAT, SMT theory (ADT, McCarthy array, extensionality, forall instantiation), TLA+ symbolic liveness/refinement accounting, `proof/simp` pattern/path rewriting, and CALM lattice/coordination kernel checkers are now generated directly from formally proved Lion specifications and enforced under `pure_kernel_file` in `policy/repo-invariants.json`. Top-level conjunctions of quantified goals now produce directly `proof/valid?`-verified `cases` certificates.

**Alternatives considered.**

- Leave the remaining five proof-kernel checkers hand-written in TypeScript and split conjunction theorems manually in every spec. Splitting the prover's conjunction handling in `proof.ts` strengthens Lion itself for all users while enabling direct formal verification and code generation of the complete trusted proof kernel.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `conjunction-cases-proofs-and-full-verified-proof-kernel`: `prove-top-level-conjunctions-into-cases-and-extract-remaining-5-proof-kernels`. "Added `proveConjunction` in `packages/core/src/logic/proof.ts` so top-level conjunction goals assemble kernel-verifiable `{ kind: "cases", cases: [...] }` certificates when every conjunct proves and passes `proof/valid?`; fixed `dynamicTypes` return-coercion in both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` to preserve TypeScript `value is T` type predicates; and specified, formally verified, extracted, and wired five new zero-I/O kernel modules (`sat-kernel`, `smt-theory-kernel`, `temporal-kernel`, `simp-kernel`, and `calm-kernel`), bringing the verified self-hosted suite to 18 specs and 78 kernel-checked theorems while maintaining an exact byte-for-byte Stage 1 === Stage 2 bootstrap fixed point (86,925 bytes)."

<a id="lean-lion-ts-codegen-and-full-kinded-verifier-extraction"></a>

## lean-lion-ts-codegen-and-full-kinded-verifier-extraction

Now: `static-cast-elision-shared-get-helper-and-extract-sos-dpll-t-invariant-wire-kernels`.

- 2026-11-30 `lean-lion-ts-codegen-and-full-kinded-verifier-extraction`: `static-cast-elision-shared-get-helper-and-extract-sos-dpll-t-invariant-wire-kernels` over `verbose-inline-dynamic-casts-and-ternaries`, `leaving-sos-dpll-t-invariant-and-wire-verifiers-hand-written`: "Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with static type-skipping (`alreadyTypedAs`, `isAtomicReturnOfType`), a shared `__get` helper for `dynamicTypes` 3-arg `object/get`, and literal property keys on `object/set`; extended `proveConjunction` in `packages/core/src/logic/proof.ts` to handle 1-element simplified `and` forms; and specified, formally verified, extracted, and wired four new zero-I/O kernels (`sos-kernel`, `dpll-t-kernel`, `invariant-cert-kernel`, and `wire-kernel`), bringing the verified suite to 22 specs and 92 kernel-checked theorems with an exact Stage-1 === Stage-2 bootstrap fixed point at 70,495 bytes (down 18.9% from 86,925 bytes)." (`lean-codegen-and-full-verifier-extraction.json`)

<a id="lean-codegen-and-full-verifier-extraction"></a>

### Lean Lion-to-TypeScript codegen, single-conjunct proof unwrapping, and four verified verifier/wire kernels

Recorded 2026-11-30 in `history/notes/lean-codegen-and-full-verifier-extraction.json`.

**Context.** In dynamicTypes mode, the self-hosted Lion-to-TypeScript compiler emitted redundant `as unknown as T` casts on statically known primitives/arrays and repeated verbose 6-line `Object.hasOwn(...) ? ... : fb` ternaries on every `object/get`, inflating generated file size and cyclomatic/cognitive complexity. Meanwhile, four core certificate-verification and wire-codec components remained hand-written in TypeScript (`sos`, `dpll-t`, `bmc`/`inductive-invariant`/`k-induction` in `proof.ts`, and JSON wire tag/rational validation in `wire.ts`), and `proveGoal` failed to unwrap 1-element simplified `and` conjunctions into kernel-valid certificates.

**Decision.** Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with static type-skipping (`alreadyTypedAs`, `isAtomicReturnOfType`), a shared `__get` helper for `dynamicTypes` 3-arg `object/get`, and literal property keys on `object/set`; extended `proveConjunction` in `packages/core/src/logic/proof.ts` to handle 1-element simplified `and` forms; and specified, formally verified, extracted, and wired four new zero-I/O kernels (`sos-kernel`, `dpll-t-kernel`, `invariant-cert-kernel`, and `wire-kernel`), bringing the verified suite to 22 specs and 92 kernel-checked theorems with an exact Stage-1 === Stage-2 bootstrap fixed point at 70,495 bytes (down 18.9% from 86,925 bytes).

**Consequences.** Every kinded proof verifier in `proof.ts`'s `KINDED_PROOF_VERIFIERS` table plus the JSON wire codec tag/rational validator is now backed by formally verified Lion specifications enforced under `pure_kernel_file` in `policy/repo-invariants.json`. Leaner compiler codegen offset almost the entire line footprint of adding four new modules (+36 code lines, -16 nesting-weighted decisions vs `812b5e1`) and cut `lion-compiler.ts` by 16.4 KB.

**Alternatives considered.**

- Continue emitting inline `Object.hasOwn` ternaries and unconditional casts in `dynamicTypes` mode. Each inline `object/get` added 6 lines and +1 cyclomatic branch, making generated TypeScript larger and more complex than the hand-written code it replaced.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `lean-lion-ts-codegen-and-full-kinded-verifier-extraction`: `static-cast-elision-shared-get-helper-and-extract-sos-dpll-t-invariant-wire-kernels`. "Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with static type-skipping (`alreadyTypedAs`, `isAtomicReturnOfType`), a shared `__get` helper for `dynamicTypes` 3-arg `object/get`, and literal property keys on `object/set`; extended `proveConjunction` in `packages/core/src/logic/proof.ts` to handle 1-element simplified `and` forms; and specified, formally verified, extracted, and wired four new zero-I/O kernels (`sos-kernel`, `dpll-t-kernel`, `invariant-cert-kernel`, and `wire-kernel`), bringing the verified suite to 22 specs and 92 kernel-checked theorems with an exact Stage-1 === Stage-2 bootstrap fixed point at 70,495 bytes (down 18.9% from 86,925 bytes)."

<a id="hundred-verified-theorems-typed-params-and-core-deduplication"></a>

## hundred-verified-theorems-typed-params-and-core-deduplication

Now: `extract-sandbox-envelope-calendar-kernels-and-consolidate-cross-file-duplicates`.

- 2026-11-30 `hundred-verified-theorems-typed-params-and-core-deduplication`: `extract-sandbox-envelope-calendar-kernels-and-consolidate-cross-file-duplicates` over `keeping-duplicate-calendar-and-bfs-implementations`, `emitting-casts-on-typed-parameters`: "Added parameter-type tracking (`paramTypes` / `paramMatchesType`) to both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json`; specified, formally proved, extracted, and wired `sandbox-kernel`, `envelope-kernel`, and `calendar-kernel` (including an unbounded 400-year Gregorian era theorem of 146,097 days and 7-periodicity of `floorMod`, reaching 25 verified specs and 100 kernel-checked theorems with exact Stage-1 === Stage-2 bootstrap fixed point at 71,861 bytes); and consolidated duplicate BFS path reconstruction, calendar math, opaque/value predicate wrappers, `optionsObjectError`, and `show` helpers across `@lionlang/core`." (`hundred-theorems-and-core-deduplication.json`)

<a id="hundred-theorems-and-core-deduplication"></a>

### 100 verified Lion theorems across 25 specs, typed compiler params, and core deduplication

Recorded 2026-11-30 in `history/notes/hundred-theorems-and-core-deduplication.json`.

**Context.** Three pure policy, audit, and arithmetic components (`evaluation/sandbox.ts`, `logic/envelope.ts`, and proleptic Gregorian calendar arithmetic duplicated across `modules/time.ts` and `logic/symbolic.ts`) remained hand-written, with `isAllowed` in `sandbox.ts` sitting at the cyclomatic complexity ceiling (14). Meanwhile, cross-file duplicate code existed in BFS path reconstruction (`ltl.ts`/`temporal.ts`), predicate maps (`symbols.ts`/`symbolic.ts`), `optionsObjectError` (`bmc.ts`/`simp.ts`/`temporal.ts`), and `show` (`query-options.ts`/`aggregates.ts`), and the Lion-to-TypeScript compiler still emitted casts on already-typed function parameters.

**Decision.** Added parameter-type tracking (`paramTypes` / `paramMatchesType`) to both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json`; specified, formally proved, extracted, and wired `sandbox-kernel`, `envelope-kernel`, and `calendar-kernel` (including an unbounded 400-year Gregorian era theorem of 146,097 days and 7-periodicity of `floorMod`, reaching 25 verified specs and 100 kernel-checked theorems with exact Stage-1 === Stage-2 bootstrap fixed point at 71,861 bytes); and consolidated duplicate BFS path reconstruction, calendar math, opaque/value predicate wrappers, `optionsObjectError`, and `show` helpers across `@lionlang/core`.

**Consequences.** Every complexity metric in `packages/core/src` moved downward against `ad8ffd4` (-11 code lines, -5 functions, -25 paths, -25 nesting-weighted decisions) while adding three formally verified modules and removing `isAllowed (14)` from the hardest-functions list. All 25 specs (100 theorems) verify with `proof/valid? = true`, zero drift, and zero `policy` violations across 3,608 facts.

**Alternatives considered.**

- Keep duplicate Gregorian calendar math in `modules/time.ts` and `logic/symbolic.ts` and duplicate BFS helpers in `ltl.ts` and `temporal.ts`. Extracting a single verified `calendar-kernel` under `numbers/` (reusing `exact-math.floorDiv`) and sharing `bfsParents`/`reconstructPath` from `ltl.ts` removes maintenance drift while shrinking core size and decision complexity.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `hundred-verified-theorems-typed-params-and-core-deduplication`: `extract-sandbox-envelope-calendar-kernels-and-consolidate-cross-file-duplicates`. "Added parameter-type tracking (`paramTypes` / `paramMatchesType`) to both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json`; specified, formally proved, extracted, and wired `sandbox-kernel`, `envelope-kernel`, and `calendar-kernel` (including an unbounded 400-year Gregorian era theorem of 146,097 days and 7-periodicity of `floorMod`, reaching 25 verified specs and 100 kernel-checked theorems with exact Stage-1 === Stage-2 bootstrap fixed point at 71,861 bytes); and consolidated duplicate BFS path reconstruction, calendar math, opaque/value predicate wrappers, `optionsObjectError`, and `show` helpers across `@lionlang/core`."

<a id="prolly-kernel-type-aware-codegen-and-core-consolidation"></a>

## prolly-kernel-type-aware-codegen-and-core-consolidation

Now: `upgrade-compiler-type-inference-extract-prolly-kernel-and-consolidate-logic-duplicates`.

- 2026-11-30 `prolly-kernel-type-aware-codegen-and-core-consolidation`: `upgrade-compiler-type-inference-extract-prolly-kernel-and-consolidate-logic-duplicates` over `keeping-redundant-dynamic-casts-in-generated-kernels`, `leaving-duplicate-logic-helpers-across-core`: "Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with `number/min`/`number/max`, thousands-separator formatting (`groupThousands`), sound expression/local/sibling type inference (`inferExprType`, `fnReturns`, `emitBlockBody` local types), and single-variable tail-call `+=`/`-=` compaction (exact Stage-1 === Stage-2 bootstrap fixed point at 76,185 bytes matching Stage 0 across 26 specs / 103 kernel-checked theorems); extracted and wired `specs/prolly-kernel.lion.json` -> `packages/core/src/logic/prolly-kernel.ts` (3 unbounded/algebraic theorems); and consolidated structural duplicates across `prolly.ts`, `symbolic.ts`, `symbols.ts`, `induction.ts`, `proof.ts`, `inclusion.ts`, `errors/evaluation.ts` (`asLogicFailure`), `journal.ts`, and `object-store.ts`." (`prolly-kernel-type-aware-codegen-and-core-consolidation.json`)

<a id="prolly-kernel-type-aware-codegen-and-core-consolidation"></a>

### Verified prolly-kernel, type-aware Lion->TS codegen, and core logic consolidation

Recorded 2026-11-30 in `history/notes/prolly-kernel-type-aware-codegen-and-core-consolidation.json`.

**Context.** Content-defined Prolly-tree chunk-bound clamping, boundary splitting, and lexicographic key ordering in `logic/prolly.ts` remained hand-written alongside duplicated root-assembly and fact-encoding blocks; the self-hosted Lion-to-TypeScript compiler lacked `number/min`/`number/max`, numeric-separator formatting, sound expression-type inference, and single-variable tail-call compaction (causing redundant `as unknown as T` casts across all `dynamicTypes` specs); and `symbolic.ts`, `symbols.ts`, `induction.ts`, `proof.ts`, `inclusion.ts`, `journal.ts`, and `object-store.ts` carried repeated polynomial, rounding, record/list matching, guarded-induction, context-factory, error-wrapping, and checkpoint-selection logic.

**Decision.** Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with `number/min`/`number/max`, thousands-separator formatting (`groupThousands`), sound expression/local/sibling type inference (`inferExprType`, `fnReturns`, `emitBlockBody` local types), and single-variable tail-call `+=`/`-=` compaction (exact Stage-1 === Stage-2 bootstrap fixed point at 76,185 bytes matching Stage 0 across 26 specs / 103 kernel-checked theorems); extracted and wired `specs/prolly-kernel.lion.json` -> `packages/core/src/logic/prolly-kernel.ts` (3 unbounded/algebraic theorems); and consolidated structural duplicates across `prolly.ts`, `symbolic.ts`, `symbols.ts`, `induction.ts`, `proof.ts`, `inclusion.ts`, `errors/evaluation.ts` (`asLogicFailure`), `journal.ts`, and `object-store.ts`.

**Consequences.** Net complexity in `packages/core/src` moved down against `a50a892` (-54 code lines to 62,996, -33 paths, -55 nesting-weighted decisions, -5 value-kind tests) even while adding the verified 61-line `prolly-kernel.ts`, with zero change to semantic vocabulary (28 forms, 184 library functions, 12 error kinds, 409 messages, 2,070 grid cells, 2 exceptions) and zero `policy` violations across 3,613 facts.

**Alternatives considered.**

- Keep emitting `as unknown as T` on dynamicTypes expressions and leave duplicate helpers across `logic/`. Teaching the verified self-hosted compiler sound expression-type inference eliminates redundant casts across every current and future spec simultaneously, while consolidating shared helpers cuts code lines and decision nesting across the core engine.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `prolly-kernel-type-aware-codegen-and-core-consolidation`: `upgrade-compiler-type-inference-extract-prolly-kernel-and-consolidate-logic-duplicates`. "Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with `number/min`/`number/max`, thousands-separator formatting (`groupThousands`), sound expression/local/sibling type inference (`inferExprType`, `fnReturns`, `emitBlockBody` local types), and single-variable tail-call `+=`/`-=` compaction (exact Stage-1 === Stage-2 bootstrap fixed point at 76,185 bytes matching Stage 0 across 26 specs / 103 kernel-checked theorems); extracted and wired `specs/prolly-kernel.lion.json` -> `packages/core/src/logic/prolly-kernel.ts` (3 unbounded/algebraic theorems); and consolidated structural duplicates across `prolly.ts`, `symbolic.ts`, `symbols.ts`, `induction.ts`, `proof.ts`, `inclusion.ts`, `errors/evaluation.ts` (`asLogicFailure`), `journal.ts`, and `object-store.ts`."

<a id="verified-kernels-below-main-baseline"></a>

## verified-kernels-below-main-baseline

Now: `merge-guards-in-compiler-extract-three-kernels-and-compact-core-below-main`.

- 2026-11-30 `verified-kernels-below-main-baseline`: `merge-guards-in-compiler-extract-three-kernels-and-compact-core-below-main` over `growing-core-lines-while-adding-verified-kernels`, `leaving-repeated-state-and-duplicate-helpers-across-logic-modules`: "Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with consecutive guard merging and De Morgan normalization (`emitCondStatements`/`joinMergedCond`/`flushNegRun`), `bigint`-aware dynamic numeric casts (`numericDynType`), and `asSearchArray` receiver casts for `array/includes?`/`array/indexOf` (exact Stage-1 === Stage-2 bootstrap fixed point at 81,942 bytes matching Stage 0 across 29 specs / 112 kernel-checked theorems); extracted and wired `specs/magic-kernel.lion.json`, `specs/query-options-kernel.lion.json`, and `specs/pdr-kernel.lion.json` (+9 theorems) into `magic.ts`, `calm.ts`, `weights.ts`, `model.ts`, `database.ts`, `query-options.ts`, and `pdr.ts`; and compacted `@lionlang/core` across 21 `logic/` modules via local context bundles (`InductionProblem`, `DpllTState`, `BmcStepEnv`, `PdrEnv`, etc.) and cross-file deduplication (`isNonTrivialScc`, `findFairnessViolation`, `fitsUniformContainer`, `optionalFunctionField`, `isPlainObject`, `formDefName`)." (`verified-kernels-below-main-baseline.json`)

<a id="verified-kernels-below-main-baseline"></a>

### 29 verified Lion kernels (112 theorems), guard-merging compiler, and core compacted below main baseline

Recorded 2026-11-30 in `history/notes/verified-kernels-below-main-baseline.json`.

**Context.** Magic-set rewriting helpers (`logic/magic.ts`), query option validation (`logic/query-options.ts`), and Farkas weight combination in PDR (`logic/pdr.ts`) remained hand-written; the self-hosted Lion-to-TypeScript compiler emitted separate consecutive guard `if` statements without De Morgan merging, hardcoded `number` casts inside `bigint` specs, and lacked receiver casts for `array/includes?`/`array/indexOf` on `readonly string[]` under `dynamicTypes`; and `@lionlang/core` still sat 1,125 code lines above `main`'s 61,871-line baseline due to repeated parameter lists and cross-file helper duplication across `logic/`.

**Decision.** Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with consecutive guard merging and De Morgan normalization (`emitCondStatements`/`joinMergedCond`/`flushNegRun`), `bigint`-aware dynamic numeric casts (`numericDynType`), and `asSearchArray` receiver casts for `array/includes?`/`array/indexOf` (exact Stage-1 === Stage-2 bootstrap fixed point at 81,942 bytes matching Stage 0 across 29 specs / 112 kernel-checked theorems); extracted and wired `specs/magic-kernel.lion.json`, `specs/query-options-kernel.lion.json`, and `specs/pdr-kernel.lion.json` (+9 theorems) into `magic.ts`, `calm.ts`, `weights.ts`, `model.ts`, `database.ts`, `query-options.ts`, and `pdr.ts`; and compacted `@lionlang/core` across 21 `logic/` modules via local context bundles (`InductionProblem`, `DpllTState`, `BmcStepEnv`, `PdrEnv`, etc.) and cross-file deduplication (`isNonTrivialScc`, `findFairnessViolation`, `fitsUniformContainer`, `optionalFunctionField`, `isPlainObject`, `formDefName`).

**Consequences.** `packages/core/src` dropped by 1,135 code lines against `1b58a90` (62,996 -> 61,861, -1.8%) and crossed 10 code lines below `main`'s 61,871 baseline while every complexity metric moved down against `1b58a90` (-3 functions, -55 paths, -70 nesting-weighted decisions, -1 value-kind test), holding 29 verified specs / 112 kernel-checked theorems, zero semantic changes (28 forms, 184 library functions, 12 error kinds, 409 messages, 2,070 grid cells, 2 exceptions), and zero `policy` violations across 3,633 facts.

**Alternatives considered.**

- Continue adding verified kernels without compacting the compiler output or deduplicating `@lionlang/core`. Letting `@lionlang/core` grow monotonically violates Lion's complexity goal; teaching the self-hosted compiler guard merging and compacting duplicated logic keeps the growing verified-kernel corpus smaller than the pre-migration `main` baseline.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `verified-kernels-below-main-baseline`: `merge-guards-in-compiler-extract-three-kernels-and-compact-core-below-main`. "Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with consecutive guard merging and De Morgan normalization (`emitCondStatements`/`joinMergedCond`/`flushNegRun`), `bigint`-aware dynamic numeric casts (`numericDynType`), and `asSearchArray` receiver casts for `array/includes?`/`array/indexOf` (exact Stage-1 === Stage-2 bootstrap fixed point at 81,942 bytes matching Stage 0 across 29 specs / 112 kernel-checked theorems); extracted and wired `specs/magic-kernel.lion.json`, `specs/query-options-kernel.lion.json`, and `specs/pdr-kernel.lion.json` (+9 theorems) into `magic.ts`, `calm.ts`, `weights.ts`, `model.ts`, `database.ts`, `query-options.ts`, and `pdr.ts`; and compacted `@lionlang/core` across 21 `logic/` modules via local context bundles (`InductionProblem`, `DpllTState`, `BmcStepEnv`, `PdrEnv`, etc.) and cross-file deduplication (`isNonTrivialScc`, `findFairnessViolation`, `fitsUniformContainer`, `optionalFunctionField`, `isPlainObject`, `formDefName`)."

<a id="verified-kernels-complexity-below-main"></a>

## verified-kernels-complexity-below-main

Now: `upgrade-compiler-extract-four-kernels-and-consolidate-core-below-main`.

- 2026-11-30 `verified-kernels-complexity-below-main`: `upgrade-compiler-extract-four-kernels-and-consolidate-core-below-main` over `emitting-per-file-object-get-helpers-and-nested-boolean-conds`, `leaving-paths-and-nesting-above-main-while-expanding-verified-kernels`: "Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with shared `ownGet` import reuse, boolean `cond` expression flattening (`compileCondExpr`), and `fnParamTypes` sibling-call argument coercion (exact Stage-1 === Stage-2 bootstrap fixed point at 84,781 bytes matching Stage 0 across 33 specs / 124 kernel-checked theorems); upgraded `isNonNegativeInt` in `specs/query-options-kernel.lion.json` to a `value is number` type predicate; extracted, proved, and wired `specs/quantity-kernel.lion.json`, `specs/spine-kernel.lion.json`, `specs/aggregate-kernel.lion.json`, and `specs/graph-kernel.lion.json` (+12 kernel-checked theorems, registered as `pure_kernel_file` in `policy/repo-invariants.json`) into `modules/quantity.ts`, `logic/symbolic.ts`, `logic/spine.ts`, `logic/spine-pushdown.ts`, `logic/aggregates.ts`, and `modules/graph.ts` (and reused `validCivilDate` in `modules/time.ts` and `isNonNegativeInt` in `modules/graph.ts`); and consolidated shared helpers (`ownGet`, `pushMap`, `addMapSet`, `getMapMap` in `logic/terms.ts`; `errorMessage` in `errors/evaluation.ts`; `withDb` in `modules/proof.ts`; `onPattern` in `modules/string.ts`; `isObject` in `modules/object.ts`; `applyRupClause` in `logic/sat.ts`; `HOLDS_FORMS` in `logic/model.ts`; `tryStore` in `logic/object-store.ts`; and shared symbolic/quorum/weights/compile/database helpers)." (`verified-kernels-complexity-below-main.json`)

<a id="verified-kernels-complexity-below-main"></a>

### 33 verified Lion kernels (124 theorems), compiler upgrades, and all core complexity metrics below main

Recorded 2026-11-30 in `history/notes/verified-kernels-complexity-below-main.json`.

**Context.** Unit-exponent algebra (`modules/quantity.ts`, duplicated in `logic/symbolic.ts`), Z-set/LSM/pushdown arithmetic (`logic/spine.ts`, `logic/spine-pushdown.ts`), median/extremum-key comparison (`logic/aggregates.ts`, duplicated in `logic/symbolic.ts`), and binary-heap/PageRank/SCC/route helpers (`modules/graph.ts`) remained hand-written; the self-hosted Lion-to-TypeScript compiler emitted a local `__get` closure in every kernel using `object/get`, could not flatten boolean `cond` expressions into `||`/`&&`, and did not coerce sibling-call arguments to declared parameter types under `dynamicTypes`; and `@lionlang/core` still sat above `main` on `paths through functions` (+121) and `nesting-weighted decisions` (+39) due to repeated map-bucket, error-formatting, and module-wrapper boilerplate.

**Decision.** Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with shared `ownGet` import reuse, boolean `cond` expression flattening (`compileCondExpr`), and `fnParamTypes` sibling-call argument coercion (exact Stage-1 === Stage-2 bootstrap fixed point at 84,781 bytes matching Stage 0 across 33 specs / 124 kernel-checked theorems); upgraded `isNonNegativeInt` in `specs/query-options-kernel.lion.json` to a `value is number` type predicate; extracted, proved, and wired `specs/quantity-kernel.lion.json`, `specs/spine-kernel.lion.json`, `specs/aggregate-kernel.lion.json`, and `specs/graph-kernel.lion.json` (+12 kernel-checked theorems, registered as `pure_kernel_file` in `policy/repo-invariants.json`) into `modules/quantity.ts`, `logic/symbolic.ts`, `logic/spine.ts`, `logic/spine-pushdown.ts`, `logic/aggregates.ts`, and `modules/graph.ts` (and reused `validCivilDate` in `modules/time.ts` and `isNonNegativeInt` in `modules/graph.ts`); and consolidated shared helpers (`ownGet`, `pushMap`, `addMapSet`, `getMapMap` in `logic/terms.ts`; `errorMessage` in `errors/evaluation.ts`; `withDb` in `modules/proof.ts`; `onPattern` in `modules/string.ts`; `isObject` in `modules/object.ts`; `applyRupClause` in `logic/sat.ts`; `HOLDS_FORMS` in `logic/model.ts`; `tryStore` in `logic/object-store.ts`; and shared symbolic/quorum/weights/compile/database helpers).

**Consequences.** `packages/core/src` moved down on every complexity metric against `9a4f907` (-74 code lines, -25 functions, -124 paths, -161 nesting-weighted decisions, -26 value-kind tests) and crossed strictly below `main` on all four target metrics (61,787 code lines = -84 vs `main`, 14,900 paths = -3 vs `main`, 11,982 nesting-weighted decisions = -122 vs `main`, 350 value-kind tests = -35 vs `main`) while expanding verified coverage to 33 specs / 124 kernel-checked theorems with zero semantic changes (28 forms, 184 library functions, 12 error kinds, 409 messages, 2,070 grid cells, 2 exceptions) and zero `policy` violations across 3,661 facts.

**Alternatives considered.**

- Keep adding verified specs without eliminating compiler boilerplate or consolidating repeated map/error/wrapper helpers. Leaving local `__get` helpers in every kernel and duplicated map/error boilerplate in `core` kept decision paths and nesting above `main`; lifting those patterns into the compiler and shared helpers puts all four complexity metrics below `main` while growing verified coverage.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `verified-kernels-complexity-below-main`: `upgrade-compiler-extract-four-kernels-and-consolidate-core-below-main`. "Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with shared `ownGet` import reuse, boolean `cond` expression flattening (`compileCondExpr`), and `fnParamTypes` sibling-call argument coercion (exact Stage-1 === Stage-2 bootstrap fixed point at 84,781 bytes matching Stage 0 across 33 specs / 124 kernel-checked theorems); upgraded `isNonNegativeInt` in `specs/query-options-kernel.lion.json` to a `value is number` type predicate; extracted, proved, and wired `specs/quantity-kernel.lion.json`, `specs/spine-kernel.lion.json`, `specs/aggregate-kernel.lion.json`, and `specs/graph-kernel.lion.json` (+12 kernel-checked theorems, registered as `pure_kernel_file` in `policy/repo-invariants.json`) into `modules/quantity.ts`, `logic/symbolic.ts`, `logic/spine.ts`, `logic/spine-pushdown.ts`, `logic/aggregates.ts`, and `modules/graph.ts` (and reused `validCivilDate` in `modules/time.ts` and `isNonNegativeInt` in `modules/graph.ts`); and consolidated shared helpers (`ownGet`, `pushMap`, `addMapSet`, `getMapMap` in `logic/terms.ts`; `errorMessage` in `errors/evaluation.ts`; `withDb` in `modules/proof.ts`; `onPattern` in `modules/string.ts`; `isObject` in `modules/object.ts`; `applyRupClause` in `logic/sat.ts`; `HOLDS_FORMS` in `logic/model.ts`; `tryStore` in `logic/object-store.ts`; and shared symbolic/quorum/weights/compile/database helpers)."

<a id="verified-kernels-37-specs-bootstrap-and-core-below-main"></a>

## verified-kernels-37-specs-bootstrap-and-core-below-main

Now: `upgrade-tail-and-concat-codegen-extract-four-kernels-and-consolidate-core`.

- 2026-11-30 `verified-kernels-37-specs-bootstrap-and-core-below-main`: `upgrade-tail-and-concat-codegen-extract-four-kernels-and-consolidate-core` over `keeping-next-temp-tail-shuffles-and-redundant-concat-spreads`, `growing-core-complexity-above-main-when-adding-four-kernels`: "Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with simultaneous tuple destructuring `[a, b] = [e1, e2]` for multi-variable tail recursion, `array/make` unwrapping inside `array/concat`, flat boolean `cond` elimination (`isFlatBoolCond`) + `compileCondExpr` identity simplification, and `dynamicTypes` numeric casts for `number/min`/`number/max` (2-stage bootstrap fixed point converged at `Stage 1 (85,544 bytes) === Stage 2 (85,544 bytes)` matching Stage 0 across 37 specs / 138 kernel-checked theorems); authored, proved (`proof/valid?`), registered as `pure_kernel_file`, and wired `specs/journal-kernel.lion.json`, `specs/ontology-kernel.lion.json`, `specs/edit-distance-kernel.lion.json`, and `specs/weights-kernel.lion.json` (+14 unbounded kernel-checked theorems) into `journal.ts`, `ontology.ts`, `primitive.ts`, `checks.ts`, and `weights.ts`; reused verified `isCyclicScc` in `evaluation/profile.ts`, `valueAtPointer` in `analysis/lint.ts` (deleting duplicate `termAt`), and `isNonNegativeInt` in `bmc.ts` and `smt-theories.ts`; and consolidated `JournalView` + `executeTx` in `journal.ts`, extra-obligation loops + `decodeWitnessPair` in `bmc.ts`/`symbolic-temporal.ts`, `isTaggedArray` + `BITWISE_GATES` in `smt-theories.ts`, `assignId` + `cannotDecide` in `inclusion.ts`, and dispatch tables/helpers in `json-schema.ts`, `autofix.ts`, `checks.ts`, `ontology.ts`, `snapshot.ts`, `strata.ts`, and `weights.ts`." (`verified-kernels-37-specs-bootstrap-and-core-below-main.json`)

<a id="verified-kernels-37-specs-bootstrap-and-core-below-main"></a>

### 37 verified Lion kernels (138 theorems), simultaneous tail-recursion & concat codegen, and deeper core complexity reduction

Recorded 2026-11-30 in `history/notes/verified-kernels-37-specs-bootstrap-and-core-below-main.json`.

**Context.** Write-ahead journal range/fork partitioning (`logic/journal.ts`), ontology profiling/scoring/FK confidence (`logic/ontology.ts`), bounded Levenshtein edit distance (`evaluation/base-forms/primitive.ts`, `analysis/checks.ts`), and incremental maintenance stage/interval arithmetic (`logic/weights.ts`) remained hand-written; the self-hosted Lion-to-TypeScript compiler emitted `const __next_*` temporary shuffles for multi-variable tail recursion, redundant `...[x]` spreads for `array/concat` of `array/make`, statement blocks for flat boolean `cond` functions, and uncast `unknown` arguments to `Math.min`/`Math.max` under `dynamicTypes`; and `journal.ts`, `bmc.ts`, `ontology.ts`, `json-schema.ts`, `smt-theories.ts`, `symbolic-temporal.ts`, `inclusion.ts`, `autofix.ts`, `lint.ts`, and `checks.ts` still held duplicated helpers.

**Decision.** Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with simultaneous tuple destructuring `[a, b] = [e1, e2]` for multi-variable tail recursion, `array/make` unwrapping inside `array/concat`, flat boolean `cond` elimination (`isFlatBoolCond`) + `compileCondExpr` identity simplification, and `dynamicTypes` numeric casts for `number/min`/`number/max` (2-stage bootstrap fixed point converged at `Stage 1 (85,544 bytes) === Stage 2 (85,544 bytes)` matching Stage 0 across 37 specs / 138 kernel-checked theorems); authored, proved (`proof/valid?`), registered as `pure_kernel_file`, and wired `specs/journal-kernel.lion.json`, `specs/ontology-kernel.lion.json`, `specs/edit-distance-kernel.lion.json`, and `specs/weights-kernel.lion.json` (+14 unbounded kernel-checked theorems) into `journal.ts`, `ontology.ts`, `primitive.ts`, `checks.ts`, and `weights.ts`; reused verified `isCyclicScc` in `evaluation/profile.ts`, `valueAtPointer` in `analysis/lint.ts` (deleting duplicate `termAt`), and `isNonNegativeInt` in `bmc.ts` and `smt-theories.ts`; and consolidated `JournalView` + `executeTx` in `journal.ts`, extra-obligation loops + `decodeWitnessPair` in `bmc.ts`/`symbolic-temporal.ts`, `isTaggedArray` + `BITWISE_GATES` in `smt-theories.ts`, `assignId` + `cannotDecide` in `inclusion.ts`, and dispatch tables/helpers in `json-schema.ts`, `autofix.ts`, `checks.ts`, `ontology.ts`, `snapshot.ts`, `strata.ts`, and `weights.ts`.

**Consequences.** `packages/core/src` moved down against `1a7df6a` on code lines (61,787 -> 61,778, -9), paths (14,900 -> 14,869, -31), nesting-weighted decisions (11,982 -> 11,911, -71), and value-kind tests (350 -> 349, -1), deepening the lead below `main` across all four target metrics (-93 code lines, -34 paths, -193 nesting-weighted decisions, -36 value-kind tests) while expanding verified coverage to 37 specs / 138 kernel-checked theorems (`functions` grew +19 vs `1a7df6a` / +64 vs `main` from the 32 newly exported kernel functions), with zero semantic changes and zero `policy` violations across 3,687 facts.

**Alternatives considered.**

- Keep emitting `const __next_*` temporaries in tail-recursive kernels and leave duplicated journal/BMC/ontology/lint helpers in place. Teaching the self-hosted compiler simultaneous destructuring and `array/concat` unwrapping shrinks every tail-recursive kernel automatically, and consolidating duplicated helpers keeps `@lionlang/core` strictly smaller and simpler than `main` as verified coverage grows.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `verified-kernels-37-specs-bootstrap-and-core-below-main`: `upgrade-tail-and-concat-codegen-extract-four-kernels-and-consolidate-core`. "Upgraded both `extract-ts-core.ts` and self-hosted `specs/lion-compiler.lion.json` with simultaneous tuple destructuring `[a, b] = [e1, e2]` for multi-variable tail recursion, `array/make` unwrapping inside `array/concat`, flat boolean `cond` elimination (`isFlatBoolCond`) + `compileCondExpr` identity simplification, and `dynamicTypes` numeric casts for `number/min`/`number/max` (2-stage bootstrap fixed point converged at `Stage 1 (85,544 bytes) === Stage 2 (85,544 bytes)` matching Stage 0 across 37 specs / 138 kernel-checked theorems); authored, proved (`proof/valid?`), registered as `pure_kernel_file`, and wired `specs/journal-kernel.lion.json`, `specs/ontology-kernel.lion.json`, `specs/edit-distance-kernel.lion.json`, and `specs/weights-kernel.lion.json` (+14 unbounded kernel-checked theorems) into `journal.ts`, `ontology.ts`, `primitive.ts`, `checks.ts`, and `weights.ts`; reused verified `isCyclicScc` in `evaluation/profile.ts`, `valueAtPointer` in `analysis/lint.ts` (deleting duplicate `termAt`), and `isNonNegativeInt` in `bmc.ts` and `smt-theories.ts`; and consolidated `JournalView` + `executeTx` in `journal.ts`, extra-obligation loops + `decodeWitnessPair` in `bmc.ts`/`symbolic-temporal.ts`, `isTaggedArray` + `BITWISE_GATES` in `smt-theories.ts`, `assignId` + `cannotDecide` in `inclusion.ts`, and dispatch tables/helpers in `json-schema.ts`, `autofix.ts`, `checks.ts`, `ontology.ts`, `snapshot.ts`, `strata.ts`, and `weights.ts`."

<a id="runtime-conformance-and-core-consolidation"></a>

## runtime-conformance-and-core-consolidation

Now: `complete-weights-proof-trace-conformance-and-consolidate-core-cleanly`.

- 2026-11-30 `runtime-conformance-and-core-consolidation`: `complete-weights-proof-trace-conformance-and-consolidate-core-cleanly` over `over-abstracting-hand-written-typescript-before-compiler-upgrade`: "Added a randomized property-based live `proof/trace` + `proof/valid?` runtime conformance test for `logic/weights.ts` in `packages/core/src/logic/tests/runtime-conformance.test.ts` (completing all four core engines), and executed behavior-preserving consolidation across 50+ modules of `@lionlang/core` (unifying `BUILTINS` and lazy `boolMode` in `symbolic.ts`, sharing `sortsFor` + `intBoundConstraint` in `solver.ts`, sharing `rewriteInventedUnknowns` across `model.ts`/`weights.ts`, sharing `reachableFrom` across `strata.ts`/`maintain.ts`/`magic.ts`/`database.ts`, unifying `loadTransitionSystem`/`callBoolPredicate` in `temporal.ts`, sharing `bytesToBase64`/`base64ToBytes` across `encoding.ts`/`envelope.ts`, consolidating `evalFitAndGoals`/`subConsOf`/`appendProofCerts` in `induction.ts`, `applyJournalEntries` in `journal.ts`, `mergeEncodedEntries` in `spine.ts`, `goalProofForm` in `modules/proof.ts`, and removing trivial `Effect.gen` frames while preserving hot paths, public exports, verbatim error messages, and the `<= 14` core complexity ceiling)." (`runtime-conformance-and-core-consolidation.json`)

<a id="runtime-conformance-and-core-consolidation"></a>

### Weights proof/trace runtime conformance and behavior-preserving consolidation across @lionlang/core

Recorded 2026-11-30 in `history/notes/runtime-conformance-and-core-consolidation.json`.

**Context.** Three of the four stateful core engines (`LsmSpine`, `JournaledDatabase`, `QuorumNode`) had randomized live `proof/trace` + `proof/valid?` conformance tests, while `logic/weights.ts` lacked one; and across `@lionlang/core`, duplicated symbolic-op tables, solver/induction/proof/SMT/temporal/model/database/weights helpers, and single-yield `Effect.gen` wrappers inflated code lines, decision paths, nesting-weighted decisions, and value-kind checks.

**Decision.** Added a randomized property-based live `proof/trace` + `proof/valid?` runtime conformance test for `logic/weights.ts` in `packages/core/src/logic/tests/runtime-conformance.test.ts` (completing all four core engines), and executed behavior-preserving consolidation across 50+ modules of `@lionlang/core` (unifying `BUILTINS` and lazy `boolMode` in `symbolic.ts`, sharing `sortsFor` + `intBoundConstraint` in `solver.ts`, sharing `rewriteInventedUnknowns` across `model.ts`/`weights.ts`, sharing `reachableFrom` across `strata.ts`/`maintain.ts`/`magic.ts`/`database.ts`, unifying `loadTransitionSystem`/`callBoolPredicate` in `temporal.ts`, sharing `bytesToBase64`/`base64ToBytes` across `encoding.ts`/`envelope.ts`, consolidating `evalFitAndGoals`/`subConsOf`/`appendProofCerts` in `induction.ts`, `applyJournalEntries` in `journal.ts`, `mergeEncodedEntries` in `spine.ts`, `goalProofForm` in `modules/proof.ts`, and removing trivial `Effect.gen` frames while preserving hot paths, public exports, verbatim error messages, and the `<= 14` core complexity ceiling).

**Consequences.** `packages/core/src` moved down against `c08e894` on code lines (61,778 -> 60,203, -1,575 / -2.5%), paths through functions (14,869 -> 14,494, -375 / -2.5%), nesting-weighted decisions (11,911 -> 11,216, -695 / -5.8%), value-kind tests (349 -> 344, -5 / -1.4%), and messages (409 -> 408, -1 / -0.2%), and stands at -1,668 code lines (-2.7%), -409 paths (-2.7%), -888 nesting-weighted decisions (-7.3%), and -41 value-kind tests (-10.6%) below `main` (`functions` grew +101 vs `c08e894` / +165 vs `main` from extracted helpers keeping every function at complexity <= 14). All 37 verified specs / 138 kernel-checked theorems, 2-stage bootstrap (`Stage 1 === Stage 2` at 85,544 bytes), 3,691 repo policy facts, 720/720 oracle cases, 79/79 capability tasks, 276,768 pairs cells, and 133/133 docs comparisons pass with zero regressions.

**Alternatives considered.**

- Push TypeScript-only micro-deduplication past -3,500 LOC with single-use wrappers before upgrading the self-hosted Lion-to-TypeScript compiler. Further micro-wrappers in hand-written TypeScript would inflate function count and hurt readability without reducing semantic complexity; committing this clean consolidation milestone now lets us move directly to upgrading the self-hosted Lion-to-TypeScript compiler to generate whole `@lionlang/core` modules from verified Lion specs.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `runtime-conformance-and-core-consolidation`: `complete-weights-proof-trace-conformance-and-consolidate-core-cleanly`. "Added a randomized property-based live `proof/trace` + `proof/valid?` runtime conformance test for `logic/weights.ts` in `packages/core/src/logic/tests/runtime-conformance.test.ts` (completing all four core engines), and executed behavior-preserving consolidation across 50+ modules of `@lionlang/core` (unifying `BUILTINS` and lazy `boolMode` in `symbolic.ts`, sharing `sortsFor` + `intBoundConstraint` in `solver.ts`, sharing `rewriteInventedUnknowns` across `model.ts`/`weights.ts`, sharing `reachableFrom` across `strata.ts`/`maintain.ts`/`magic.ts`/`database.ts`, unifying `loadTransitionSystem`/`callBoolPredicate` in `temporal.ts`, sharing `bytesToBase64`/`base64ToBytes` across `encoding.ts`/`envelope.ts`, consolidating `evalFitAndGoals`/`subConsOf`/`appendProofCerts` in `induction.ts`, `applyJournalEntries` in `journal.ts`, `mergeEncodedEntries` in `spine.ts`, `goalProofForm` in `modules/proof.ts`, and removing trivial `Effect.gen` frames while preserving hot paths, public exports, verbatim error messages, and the `<= 14` core complexity ceiling)."

<a id="compiler-v3-and-wave1-whole-modules"></a>

## compiler-v3-and-wave1-whole-modules

Now: `upgrade-self-hosted-compiler-to-v3-and-generate-whole-core-modules`.

- 2026-11-30 `compiler-v3-and-wave1-whole-modules`: `upgrade-self-hosted-compiler-to-v3-and-generate-whole-core-modules` over `restrict-extraction-to-small-pure-kernel-sidecars`: "Upgraded both Stage 0 (`extract-ts-core.ts`) and self-hosted Stage 1 (`specs/lion-compiler.lion.json`) compilers with v3 lowering for mutable containers (`Map`, `Set`, `WeakMap`, `array/push!`/`pop!`/`set!`/`sort-by`), structured statements (`let`/`set!`/`set-prop!`/`set-index!`, `if`/`else if`, `while`, `for-of`, `for-range`, `try`, `return`, `throw`, `continue`, `break`), `Effect` combinators (`effect/gen`, `yield*`, `succeed`/`fail`/`map`/`flatMap`/`forEach`/`try`/`sync`/`suspend`/`void`), host interop (`as`, `??`, `in-op`, `instanceof`, `typeof`, `new`, `regex`, `.`, `?.`, `.call`, `index`, `spread`, `template`, `object/spread` with `when`/`unless`), typed lambda parameters, optional/default parameters, `private:` interfaces/types, `reExports`, and `runtimeOnly` declarations (allowing pure helpers and kernel-checked theorems in the same spec to verify inside Lion while emitting the full module)." (`compiler-v3-and-wave1-whole-modules.json`)

<a id="compiler-v3-and-wave1-whole-modules"></a>

### Self-hosted Lion-to-TS compiler v3 lowering and Wave 1 whole-module generation

Recorded 2026-11-30 in `history/notes/compiler-v3-and-wave1-whole-modules.json`.

**Context.** Prior to this milestone, the self-hosted Lion-to-TypeScript compiler (`specs/lion-compiler.lion.json` and Stage 0 `packages/metrics/src/extract-ts-core.ts`) only lowered pure expression-oriented kernels (~5.0% of `@lionlang/core`), leaving stateful container, loop, and Effect modules hand-written in TypeScript.

**Decision.** Upgraded both Stage 0 (`extract-ts-core.ts`) and self-hosted Stage 1 (`specs/lion-compiler.lion.json`) compilers with v3 lowering for mutable containers (`Map`, `Set`, `WeakMap`, `array/push!`/`pop!`/`set!`/`sort-by`), structured statements (`let`/`set!`/`set-prop!`/`set-index!`, `if`/`else if`, `while`, `for-of`, `for-range`, `try`, `return`, `throw`, `continue`, `break`), `Effect` combinators (`effect/gen`, `yield*`, `succeed`/`fail`/`map`/`flatMap`/`forEach`/`try`/`sync`/`suspend`/`void`), host interop (`as`, `??`, `in-op`, `instanceof`, `typeof`, `new`, `regex`, `.`, `?.`, `.call`, `index`, `spread`, `template`, `object/spread` with `when`/`unless`), typed lambda parameters, optional/default parameters, `private:` interfaces/types, `reExports`, and `runtimeOnly` declarations (allowing pure helpers and kernel-checked theorems in the same spec to verify inside Lion while emitting the full module). Generated the first five complete production `@lionlang/core` modules directly from verified Lion specs: `logic/calc.ts`, `analysis/autofix.ts`, `logic/calm.ts`, `logic/trace.ts`, and `logic/query-options.ts`.

**Consequences.** Self-hosted bootstrap reaches exact byte-for-byte fixed point (`Stage 1 (115,346 bytes) === Stage 2 === Stage 0`) across 42 specs and 148 kernel-checked theorems (`proof/valid? = true`). Lion-generated coverage of `packages/core/src` rises from 5.0% to 7.79% (5,108 / 65,602 lines across 41/142 files). Against `be8c51c`, `packages/core/src` code lines changed by +75 (+0.1%, 60,203 -> 60,278; still -1,593 below `main`), functions +5 (5,533 -> 5,538), paths +11 (14,494 -> 14,505), nesting-weighted decisions +6 (11,216 -> 11,222), value-kind tests unchanged (344), messages unchanged (408), benchmarks 0.86x-1.14x, repo policy 3,690 facts with 0 violations, and full `@lionlang/core` (128 files / 866 tests) and `@lionlang/metrics` (28 files / 148 tests) suites pass.

**Alternatives considered.**

- Keep generating only tiny pure *-kernel.ts sidecar files and leave orchestration modules hand-written in TypeScript. Sidecar kernels cap generated coverage around 5% and split every module across two files; v3 lowering lets a single verified Lion spec own both the proved pure core and the complete production TypeScript module.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `compiler-v3-and-wave1-whole-modules`: `upgrade-self-hosted-compiler-to-v3-and-generate-whole-core-modules`. "Upgraded both Stage 0 (`extract-ts-core.ts`) and self-hosted Stage 1 (`specs/lion-compiler.lion.json`) compilers with v3 lowering for mutable containers (`Map`, `Set`, `WeakMap`, `array/push!`/`pop!`/`set!`/`sort-by`), structured statements (`let`/`set!`/`set-prop!`/`set-index!`, `if`/`else if`, `while`, `for-of`, `for-range`, `try`, `return`, `throw`, `continue`, `break`), `Effect` combinators (`effect/gen`, `yield*`, `succeed`/`fail`/`map`/`flatMap`/`forEach`/`try`/`sync`/`suspend`/`void`), host interop (`as`, `??`, `in-op`, `instanceof`, `typeof`, `new`, `regex`, `.`, `?.`, `.call`, `index`, `spread`, `template`, `object/spread` with `when`/`unless`), typed lambda parameters, optional/default parameters, `private:` interfaces/types, `reExports`, and `runtimeOnly` declarations (allowing pure helpers and kernel-checked theorems in the same spec to verify inside Lion while emitting the full module)."

<a id="wave2-whole-core-modules"></a>

## wave2-whole-core-modules

Now: `generate-10-core-algorithmic-and-runtime-modules-from-lion`.

- 2026-11-30 `wave2-whole-core-modules`: `generate-10-core-algorithmic-and-runtime-modules-from-lion` over `stop-whole-module-generation-after-wave1`: "Extended both Stage 0 (`extract-ts-core.ts`) and self-hosted Stage 1 (`specs/lion-compiler.lion.json`) compilers with `afterFunctions` module constants, `global` references, bare `catch` blocks, rest parameter lowering, and compound assignment (`*=`, `||=`, `&&=`) shorthands, then generated 10 complete production `@lionlang/core` modules directly from verified Lion specs: `logic/reasons.ts`, `logic/watch.ts`, `logic/algorithms.ts`, `evaluation/wire.ts`, `logic/snapshot.ts`, `logic/aggregates.ts`, `logic/spine-pushdown.ts`, `logic/inclusion.ts`, `logic/strata.ts`, and `logic/polynomial.ts`." (`wave2-whole-core-modules.json`)

<a id="wave2-whole-core-modules"></a>

### Wave 2 whole-module Lion generation across 10 core logic and evaluation modules

Recorded 2026-11-30 in `history/notes/wave2-whole-core-modules.json`.

**Context.** After upgrading the self-hosted Lion-to-TypeScript compiler to v3 and generating the first 5 complete `@lionlang/core` modules (7.79% generated), core algorithmic and runtime modules including Tarjan SCC stratification, exact multivariate polynomials, schema inclusion, lattice aggregates, semi-join spine pushdown, snapshots, query watchers, algorithms, schema reasons, and wire serialization remained hand-written TypeScript.

**Decision.** Extended both Stage 0 (`extract-ts-core.ts`) and self-hosted Stage 1 (`specs/lion-compiler.lion.json`) compilers with `afterFunctions` module constants, `global` references, bare `catch` blocks, rest parameter lowering, and compound assignment (`*=`, `||=`, `&&=`) shorthands, then generated 10 complete production `@lionlang/core` modules directly from verified Lion specs: `logic/reasons.ts`, `logic/watch.ts`, `logic/algorithms.ts`, `evaluation/wire.ts`, `logic/snapshot.ts`, `logic/aggregates.ts`, `logic/spine-pushdown.ts`, `logic/inclusion.ts`, `logic/strata.ts`, and `logic/polynomial.ts`.

**Consequences.** Self-hosted bootstrap reaches exact byte-for-byte fixed point (`Stage 1 (116,866 bytes) === Stage 2 === Stage 0`) across 52 specs and 159 kernel-checked theorems (`proof/valid? = true`). Lion-generated coverage of `packages/core/src` rises from 7.79% to 11.71% (7,685 / 65,626 lines across 51/142 files). Against `af81ffd`, `packages/core/src` code lines changed by +113 (+0.2%, 60,278 -> 60,391; still -1,480 below `main`), functions +10 (5,538 -> 5,548), paths +19 (14,505 -> 14,524), nesting-weighted decisions +19 (11,222 -> 11,241), value-kind tests unchanged (344), messages unchanged (408), benchmarks 0.88x-1.17x (`300 rules` 1.17x, `shortest distances by lattice recursion` 1.12x), repo policy 3,690 facts with 0 violations, and all 128/128 `@lionlang/core` test files (866 tests) pass.

**Alternatives considered.**

- Stop whole-module generation after the Wave 1 proof-tooling modules. Generating `strata.ts`, `polynomial.ts`, `inclusion.ts`, `aggregates.ts`, `spine-pushdown.ts`, `snapshot.ts`, and `wire.ts` proves the self-hosted v3 compiler handles Tarjan's SCC, exact BigInt/rational polynomial arithmetic, Effect pipelines, and WeakMap memoization with zero behavioral or performance regressions.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `wave2-whole-core-modules`: `generate-10-core-algorithmic-and-runtime-modules-from-lion`. "Extended both Stage 0 (`extract-ts-core.ts`) and self-hosted Stage 1 (`specs/lion-compiler.lion.json`) compilers with `afterFunctions` module constants, `global` references, bare `catch` blocks, rest parameter lowering, and compound assignment (`*=`, `||=`, `&&=`) shorthands, then generated 10 complete production `@lionlang/core` modules directly from verified Lion specs: `logic/reasons.ts`, `logic/watch.ts`, `logic/algorithms.ts`, `evaluation/wire.ts`, `logic/snapshot.ts`, `logic/aggregates.ts`, `logic/spine-pushdown.ts`, `logic/inclusion.ts`, `logic/strata.ts`, and `logic/polynomial.ts`."

<a id="core-consolidation-before-wave3"></a>

## core-consolidation-before-wave3

Now: `consolidate-all-four-core-clusters-before-wave3-lion-generation`.

- 2026-12-01 `core-consolidation-before-wave3`: `consolidate-all-four-core-clusters-before-wave3-lion-generation` over `port-unconsolidated-modules-directly-into-lion-specs`, `delete-exported-pure-kernel-sidecar-files`: "Executed behavior-preserving structural consolidations across all 4 core clusters: unified SMT/SAT boolean Tseitin encoding and EUF E-matching (`sat.ts`, `euf.ts`, `smt-theories.ts`, `smt.ts`), unified symbolic value predicates, list/record fitting, and solver certificate/scaling helpers (`symbolic.ts`, `symbols.ts`, `solver.ts`, `certificate.ts`), unified solver step execution, binding-form direction tables, single-pass `testEach`, shared net-delta counters, and `TupleSet` cold-path compaction (`model.ts`, `compile.ts`, `database.ts`, `weights.ts`, `explain.ts`, `maintain.ts`), and eliminated boilerplate across proof/induction/BMC/PDR/simp, analysis (`lint.ts`, `analyze.ts`, `checks.ts`), evaluation `resolveLogic`, storage `Effect.gen({ self: this })` + `ObjectStore` JSON helpers, `json-schema.ts`, `modules/object.ts`, and `modules/time.ts`." (`core-consolidation-before-wave3.json`)

<a id="core-consolidation-before-wave3"></a>

### Deep behavior-preserving consolidation across @lionlang/core before Wave 3 Lion generation

Recorded 2026-12-01 in `history/notes/core-consolidation-before-wave3.json`.

**Context.** Before porting remaining large hand-written `@lionlang/core` modules into verified Lion specs in Wave 3+, duplicate code remained across the prover/induction/BMC/SMT/SAT/EUF layers, symbolic evaluation tables, linear solver/certificate arithmetic, Datalog engine (`model.ts`, `database.ts`, `weights.ts`, `compile.ts`, `explain.ts`, `maintain.ts`), analysis, evaluation special forms, storage/consensus (`object-store.ts`, `spine.ts`, `quorum.ts`, `journal.ts`, `prolly.ts`), and `modules/object.ts`.

**Decision.** Executed behavior-preserving structural consolidations across all 4 core clusters: unified SMT/SAT boolean Tseitin encoding and EUF E-matching (`sat.ts`, `euf.ts`, `smt-theories.ts`, `smt.ts`), unified symbolic value predicates, list/record fitting, and solver certificate/scaling helpers (`symbolic.ts`, `symbols.ts`, `solver.ts`, `certificate.ts`), unified solver step execution, binding-form direction tables, single-pass `testEach`, shared net-delta counters, and `TupleSet` cold-path compaction (`model.ts`, `compile.ts`, `database.ts`, `weights.ts`, `explain.ts`, `maintain.ts`), and eliminated boilerplate across proof/induction/BMC/PDR/simp, analysis (`lint.ts`, `analyze.ts`, `checks.ts`), evaluation `resolveLogic`, storage `Effect.gen({ self: this })` + `ObjectStore` JSON helpers, `json-schema.ts`, `modules/object.ts`, and `modules/time.ts`.

**Consequences.** Against `819a087`, `packages/core/src` (without tests) dropped by -561 code lines (60,391 -> 59,830, -0.9%), -168 paths (14,524 -> 14,356, -1.2%), -275 nesting-weighted decisions (11,241 -> 10,966, -2.4%), -4 value-kind tests (344 -> 340), -1 message (408 -> 407), and eliminated both `analyzeNode` (14 -> 6) and `refute` (14 -> 8) from the cyclomatic ceiling. Against `main`, total `packages/core/src` dropped by -2,041 code lines (61,871 -> 59,830, -3.3%; -4,680+ raw lines cut across existing non-test files offset by +3,359 lines in 35 newly added verified kernel files), -547 paths (-3.7%), -1,138 nesting-weighted decisions (-9.4%), and -45 value-kind tests (-11.7%). All semantic and formal gates pass: 720/720 oracle, 79/79 capability tasks, 0/276,768 surprising grid pairs, 0/133 doc diffs, 3,688 repo policy facts with 0 violations, 52/52 verified specs (159 theorems) at exact Stage 1 === Stage 2 === Stage 0 fixed point, and all workspace typechecks and tests pass.

**Alternatives considered.**

- Port un-consolidated modules directly into Lion specs in Wave 3. Consolidating first removes duplicate tables, encoders, net counters, and solver-step wrappers once in TypeScript so Wave 3+ Lion specs are smaller, simpler, and cleaner to prove.
- Delete exported sidecar `*-kernel.ts` files to push total LOC lower before Wave 3. The 7 cycle-free sidecar kernels are declared as `pure_kernel_file` facts in `policy/repo-invariants.json` and exported in `packages/core/package.json`; preserving them respects documented package contracts while Wave 3+ whole-module generation progressively supersedes hand-written wrappers.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `core-consolidation-before-wave3`: `consolidate-all-four-core-clusters-before-wave3-lion-generation`. "Executed behavior-preserving structural consolidations across all 4 core clusters: unified SMT/SAT boolean Tseitin encoding and EUF E-matching (`sat.ts`, `euf.ts`, `smt-theories.ts`, `smt.ts`), unified symbolic value predicates, list/record fitting, and solver certificate/scaling helpers (`symbolic.ts`, `symbols.ts`, `solver.ts`, `certificate.ts`), unified solver step execution, binding-form direction tables, single-pass `testEach`, shared net-delta counters, and `TupleSet` cold-path compaction (`model.ts`, `compile.ts`, `database.ts`, `weights.ts`, `explain.ts`, `maintain.ts`), and eliminated boilerplate across proof/induction/BMC/PDR/simp, analysis (`lint.ts`, `analyze.ts`, `checks.ts`), evaluation `resolveLogic`, storage `Effect.gen({ self: this })` + `ObjectStore` JSON helpers, `json-schema.ts`, `modules/object.ts`, and `modules/time.ts`."

<a id="self-hosted-compiler-v4-full-core-generation"></a>

## self-hosted-compiler-v4-full-core-generation

Now: `generate-98-percent-of-core-from-verified-lion-specs-via-compiler-v4`.

- 2026-12-01 `self-hosted-compiler-v4-full-core-generation`: `generate-98-percent-of-core-from-verified-lion-specs-via-compiler-v4` over `stop-at-zero-class-modules-only`, `generate-minimal-ts-host-boundary-tags-and-schemas`: "Upgraded both Stage 0 (`packages/metrics/src/extract-ts-core.ts`) and Stage 1 (`specs/lion-compiler.lion.json`) to compiler v4.0 while preserving the exact byte-for-byte 3-stage bootstrap fixed point (Stage 1 === Stage 2 === Stage 0)." (`self-hosted-compiler-v4-full-core-generation.json`)

<a id="self-hosted-compiler-v4-full-core-generation"></a>

### Self-hosted Lion compiler v4.0 and 98.33% verified Lion-to-TypeScript generation of @lionlang/core

Recorded 2026-12-01 in `history/notes/self-hosted-compiler-v4-full-core-generation.json`.

**Context.** After completing Direction (2.) soundness hardening and deep core consolidation (646d189), @lionlang/core stood at 11.81% generated (51/142 non-test files, 52 specs, 159 kernel-checked theorems) via self-hosted compiler v3.1. The remaining 91 handwritten modules (~57.4k lines) required class declarations, abstract classes, generators, async functions, generic nested lambdas, destructuring bindings/loops, switch statements, general C-style for loops, bitwise operators, BigInt literals, satisfies expressions, Effect.gen({ self }), and file-level Biome directives.

**Decision.** Upgraded both Stage 0 (`packages/metrics/src/extract-ts-core.ts`) and Stage 1 (`specs/lion-compiler.lion.json`) to compiler v4.0 while preserving the exact byte-for-byte 3-stage bootstrap fixed point (Stage 1 === Stage 2 === Stage 0). Fixed three real compiler bugs caught during self-hosting (scientific-notation integer formatting for `1e100`, `yield*` precedence in ternary conditions, and escaping NUL/CR/LF bytes in template literals). Generated all 81 remaining non-host modules across Waves 3A (10 logic/prover modules), 3B (48 stdlib, evaluator, special-form, analysis, and zero-class logic engines), and 3C (23 class-bearing core engines including `model`, `database`, `solver`, `symbols`, `compile`, `terms`, `prolly`, `quorum`, `graph`, `object-store`, `journal`, `euf`, `spine`, `exact`, and `lambda`), leaving only the minimal 1,021-line (1.67%) TypeScript host/service/error/schema boundary (`services/*`, `types/evaluation.ts`, `schemas/*`, `errors/evaluation.ts`).

**Consequences.** @lionlang/core is now 98.33% generated from formally verified Lion specs (132/142 non-test files, 60,290/61,311 lines; 133 total specs including the self-hosted compiler with 244 kernel-checked `proof/valid? = true` theorems). Exact 3-stage bootstrap holds byte-for-byte: Stage 1 (148,931 bytes) === Stage 2 (148,931 bytes) === Stage 0 across all 133 specs. Against `646d189`, `packages/core/src` (without tests) dropped by -2,574 code lines (59,830 -> 57,256, -4.3%), with 0 added functions/paths/value-kind tests. Against `main`, total `packages/core/src` dropped by -4,615 code lines (61,871 -> 57,256, -7.5%), -547 paths (-3.7%), -1,139 nesting-weighted decisions (-9.4%), and -45 value-kind tests (-11.7%). Every gate passes: 11/11 workspace test suites, 10/10 package builds and typechecks, 0 Biome issues across 1,451 files, 3,688 repo policy facts with 0 violations, 720/720 oracle, 79/79 capability tasks, 0/276,768 surprising grid pairs, 1,192 lint variants, and 0/133 doc diffs.

**Alternatives considered.**

- Stop at ~25–45% generated with zero-class modules only. Extending the self-hosted compiler cleanly with classes, generators, and generic lambdas keeps the compiler small (148,931 bytes) while letting 98.33% of @lionlang/core—including the Datalog engine, solver, Prolly trees, LSM spine, quorum consensus, and E-graph—compile directly from verified Lion specs.
- Generate the remaining 10 host/service/error/schema boundary files too. The remaining 1,021 lines (1.67%) are Effect `Context.Tag` service tags, `Schema.TaggedError` definitions, and TypeScript host type/schema declarations that form the minimal trusted TypeScript host boundary.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `self-hosted-compiler-v4-full-core-generation`: `generate-98-percent-of-core-from-verified-lion-specs-via-compiler-v4`. "Upgraded both Stage 0 (`packages/metrics/src/extract-ts-core.ts`) and Stage 1 (`specs/lion-compiler.lion.json`) to compiler v4.0 while preserving the exact byte-for-byte 3-stage bootstrap fixed point (Stage 1 === Stage 2 === Stage 0)."

<a id="honest-spec-verification-tiers"></a>

## honest-spec-verification-tiers

Now: `explicit-tiers-with-policy-ratchet`.

- 2026-12-01 `honest-spec-verification-tiers`: `explicit-tiers-with-policy-ratchet` over `placeholder-tautologies-on-runtime-specs`: "Tier every spec explicitly as `verified-kernel` or `compiled-module`, delete all 60 placeholder tautologies, enforce zero vacuous theorems and a monotonic verified-function/universal-theorem coverage ratchet in `policy/repo-invariants.json`" (`fast-verified-pipeline.json`)

<a id="plans-as-executable-lion-records"></a>

## plans-as-executable-lion-records

Now: `reify-plans-in-history-notes-with-probes`.

- 2026-12-01 `plans-as-executable-lion-records`: `reify-plans-in-history-notes-with-probes` over `ad-hoc-markdown-plans`: "Reify multi-step session plans as executable Lion decision notes (`history/notes/<topic>.json`) checked by `bun run history plan <topic>` (`packages/history/src/plan.ts` + `plan-rules.json`) and documented in `AGENTS.md` and `guidelines/recording-changes.md`." (`fast-verified-pipeline.json`)

<a id="ui-ux-formal-verification-architecture"></a>

## ui-ux-formal-verification-architecture

Now: `two-layer-proof-gated-ir`.

- 2026-12-01 `ui-ux-formal-verification-architecture`: `two-layer-proof-gated-ir` over `post-hoc-manual-playwright`, `blended-heuristic-proof-verdict`: "Extend @lionlang/ui with a unified pure-JSON UiUxSpec IR verified across two strictly separated layers: (1) a Hard Formal Layer inside Lion's Datalog, SMT (proof/smt), optimization (proof/optimize), inductive invariant (proof/invariant), BMC (proof/bmc), and TLA+ liveness (proof/liveness) proof kernel checked by proof/valid? and optionally sealed in an Ed25519 ProofEnvelope; and (2) an explicitly separated Soft Empirical Layer powered by @lionlang/typesafe-ai with why provenance and proof/sensitivity that never overrides hard pass/fail." (`ui-ux-formal-verification.json`)

<a id="ui-ux-formal-verification"></a>

### Formal UI/UX verification, skill calibration, proof-gated React/HTML compilation, and generic browser physics oracle

Recorded 2026-12-01 in `history/notes/ui-ux-formal-verification.json`.

**Context.** Teams building product UIs face two chronic gaps: accessibility, responsive layout, token discipline, and interaction-flow invariants are checked ad-hoc through brittle hand-written Playwright scripts, and hand-authored React/CSS drifts from formal specifications. At the same time, subjective aesthetic craft cannot be mathematically proven from axioms alone and must never be conflated with formal proof certificates.

**Decision.** Extend @lionlang/ui with a unified pure-JSON UiUxSpec IR verified across two strictly separated layers: (1) a Hard Formal Layer inside Lion's Datalog, SMT (proof/smt), optimization (proof/optimize), inductive invariant (proof/invariant), BMC (proof/bmc), and TLA+ liveness (proof/liveness) proof kernel checked by proof/valid? and optionally sealed in an Ed25519 ProofEnvelope; and (2) an explicitly separated Soft Empirical Layer powered by @lionlang/typesafe-ai with why provenance and proof/sensitivity that never overrides hard pass/fail. Provide composable skill packs unifying anthropics/frontend-design, emilkowalski/skills, nextlevelbuilder/ui-ux-pro-max, and pbakaus/impeccable (motion durations/curves/no-scale-zero/GPU-only/reduced-motion, tinted neutrals, concentric nested radii, AI-slop detection, dual-theme contrast, emoji-icon ban, placeholder-only input detection, and stratified-Datalog stale-waiver governance) with SMT consistency proving and good/bad example calibration (@lionlang/ui/skills), proof-gated compilers targeting both zero-runtime React TSX+CSS and standalone static or Lion-runtime HTML (@lionlang/ui/compile), a Lion-driven fuzz generator and generic browser physics/trace oracle using proof/trace (@lionlang/ui/oracle), four new closed-algebra UI primitives (ui/dialog, ui/nav, ui/form, ui/island), invariant-guarded runtime sessions, and lion ui verify|compile|calibrate CLI commands.

**Consequences.** Spec-to-code drift is eliminated for verified UIs by generating both React TSX+CSS and HTML directly from the proof-checked IR while shrinking browser verification to one generic Lion-driven physics oracle instead of manually authored Playwright suites. Unverified custom widgets must be explicitly declared via ui/island and surfaced in verification manifests. Subjective heuristics remain honest, auditable, and isolated from formal proof certificates.

**Alternatives considered.**

- Verify hand-written React/CSS post-hoc via manually authored Playwright test suites. Preserves spec-to-code drift, scales linearly in manual test maintenance per screen, and cannot symbolically prove responsive geometry or unbounded interaction invariants across all states and viewports.
- Fold subjective LLM aesthetic scores into the formal verification pass/fail verdict. Blurs the soundness boundary between kernel-verified mathematical proofs and heuristic perceptual judgments.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `ui-ux-formal-verification-architecture`: `two-layer-proof-gated-ir`. "Extend @lionlang/ui with a unified pure-JSON UiUxSpec IR verified across two strictly separated layers: (1) a Hard Formal Layer inside Lion's Datalog, SMT (proof/smt), optimization (proof/optimize), inductive invariant (proof/invariant), BMC (proof/bmc), and TLA+ liveness (proof/liveness) proof kernel checked by proof/valid? and optionally sealed in an Ed25519 ProofEnvelope; and (2) an explicitly separated Soft Empirical Layer powered by @lionlang/typesafe-ai with why provenance and proof/sensitivity that never overrides hard pass/fail."
- Stated, not checked by running Lion: `ui-ux-formal-verification` exists. "Provide composable skill packs unifying anthropics/frontend-design, emilkowalski/skills, nextlevelbuilder/ui-ux-pro-max, and pbakaus/impeccable (motion durations/curves/no-scale-zero/GPU-only/reduced-motion, tinted neutrals, concentric nested radii, AI-slop detection, dual-theme contrast, emoji-icon ban, placeholder-only input detection, and stratified-Datalog stale-waiver governance) with SMT consistency proving and good/bad example calibration (@lionlang/ui/skills), proof-gated compilers targeting both zero-runtime React TSX+CSS and standalone static or Lion-runtime HTML (@lionlang/ui/compile), a Lion-driven fuzz generator and generic browser physics/trace oracle using proof/trace (@lionlang/ui/oracle), four new closed-algebra UI primitives (ui/dialog, ui/nav, ui/form, ui/island), invariant-guarded runtime sessions, and lion ui verify|compile|calibrate CLI commands."
- Stated, not checked by running Lion: `ui-vdom-verified-kernel` exists. "Add verified Lion spec specs/ui-vdom-kernel.lion.json (5 kernel-checked theorems, proof/valid? = true) extracted to packages/ui/src/vdom-kernel.ts (reconcileOp, canReuseDomNode, shouldSyncInputValue, isSafeHrefProtocol, isVoidHtmlTag)."

<a id="chase-same-premise-verification"></a>

## chase-same-premise-verification

Now: `allow-well-formed-existential-unknown-same-pairs`.

- 2026-12-01 `chase-same-premise-verification`: `allow-well-formed-existential-unknown-same-pairs` over `unconditional-same-acceptance`, `reflexive-only-same-rejection`: "Fix `specs/proof.lion.json` so `proof/valid?` accepts `{ same: [a, b] }` nodes when `sameValue(a, b)` or when at least one side is a well-formed existential unknown `["some", "?var", goal]` while still rejecting forged equalities between distinct concrete values." (`tptp-smt-soundness-and-fof-epr.json`)

<a id="tptp-smt-soundness-and-fof-epr"></a>

### TPTP-driven SMT soundness, FOF/EPR quantifier engine, chase proof verification, and TPTP capability suite

Recorded 2026-12-01 in `history/notes/tptp-smt-soundness-and-fof-epr.json`.

**Context.** Evaluating Lion against the TPTP automated theorem proving benchmark suite uncovered three soundness and correctness bugs alongside key first-order gaps: (1) `proof/smt` returns false `satisfiable: true` instead of `unknown: true` whenever `forall` axioms remain unrefuted or non-SOS nonlinear arithmetic atoms (such as `x * y > 0`) are skipped; (2) E-matching extracts redundant sub-triggers (like `f(x)` inside `f(f(x)) = x`) and feeds pure EUF terms into quadratic `O(n^2)` linear solver calls in `shareArithEqualitiesToEuf`, causing >30s hangs on simple cyclic axioms; (3) the hardened `proof/valid?` kernel requires `sameValue(a, b)` on `{ same: [a, b] }` chase nodes, rejecting Lion's own existential key-merge proofs; and (4) `proof/smt` lacks direct uninterpreted predicates (`["P", "a"]`), functional Skolemization (`forall x. exists y. P(x, y)` -> `P(x, sk(x))`), multi-trigger E-matching, and automatic EPR finite-Herbrand grounding, and Lion has no TPTP benchmark suite in `packages/metrics/suites/`.

**Decision.** Fix SMT soundness and E-matching performance in `specs/smt.lion.json` so `proof/smt` returns `{ satisfiable: false, proved: false, unknown: true }` with `reason: "quantifiers"` or `"incomplete-theory"` whenever unrefuted `forall` axioms or dropped non-SOS nonlinear constraints remain, prunes redundant sub-triggers in `triggersForAxiom`, and restricts `shareArithEqualitiesToEuf` to variables that participate in non-trivial arithmetic constraints. Fix `specs/proof.lion.json` so `proof/valid?` accepts `{ same: [a, b] }` nodes when `sameValue(a, b)` or when at least one side is a well-formed existential unknown `["some", "?var", goal]` while still rejecting forged equalities between distinct concrete values. Extend `proof/smt` in `specs/smt.lion.json` and `specs/smt-theories.lion.json` with direct uninterpreted predicate atoms (`["P", "a"]`), NNF + functional Skolemization under `forall`, non-empty domain seeding, multi-trigger E-matching, and automatic finite-Herbrand EPR grounding (with raised instantiation budget). Add property-based tests and a permanent `packages/metrics/suites/tptp/` capability suite covering CNF, EPR (`PUZ001+1`), FOF (`SYN387+1` and Horn transitivity), TFA/SWV, and KRS existential chase, and document the new capabilities in `docs-model/`.

**Consequences.** `proof/smt` never returns a bogus `satisfiable: true` model on quantified or non-SOS nonlinear formulas, terminates in milliseconds on cyclic involutions like `forall x. f(f(x)) = x`, solves classic TPTP FOF/EPR benchmarks (`SYN387+1` Drinker's Paradox, `PUZ001+1` Aunt Agatha, multi-variable Horn transitivity) with kernel-verified `dpll-t` proofs, verifies existential chase proofs in `proof/valid?`, and tracks TPTP coverage continuously in `bun run capability`.

**Alternatives considered.**

- Build a separate Vampire/E-style saturation and superposition theorem prover inside `@lionlang/core`. A standalone superposition engine with term indexing, KBO/LPO orderings, and clause subsumption would add massive isolated complexity that does not reinforce Lion's unified Datalog + DPLL(T) + E-graph architecture.
- Accept any `{ same: [a, b] }` pair unconditionally in `proof/valid?`. Allowing arbitrary concrete pairs like `{ same: [1, 2] }` would reopen a kernel forgery hole; accepting either identical values or well-formed existential unknowns preserves soundness for concrete values while restoring verification for chase key-merges.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `smt-sound-unknown-and-ematch-pruning`: `sound-unknown-with-pruned-triggers-and-guarded-nelson-oppen`. "Fix SMT soundness and E-matching performance in `specs/smt.lion.json` so `proof/smt` returns `{ satisfiable: false, proved: false, unknown: true }` with `reason: "quantifiers"` or `"incomplete-theory"` whenever unrefuted `forall` axioms or dropped non-SOS nonlinear constraints remain, prunes redundant sub-triggers in `triggersForAxiom`, and restricts `shareArithEqualitiesToEuf` to variables that participate in non-trivial arithmetic constraints."
- Stated, not checked by running Lion: decided `chase-same-premise-verification`: `allow-well-formed-existential-unknown-same-pairs`. "Fix `specs/proof.lion.json` so `proof/valid?` accepts `{ same: [a, b] }` nodes when `sameValue(a, b)` or when at least one side is a well-formed existential unknown `["some", "?var", goal]` while still rejecting forged equalities between distinct concrete values."
- Stated, not checked by running Lion: decided `smt-fof-epr-quantifier-engine`: `predicates-functional-skolem-multitrigger-epr-in-dpllt`. "Extend `proof/smt` in `specs/smt.lion.json` and `specs/smt-theories.lion.json` with direct uninterpreted predicate atoms (`["P", "a"]`), NNF + functional Skolemization under `forall`, non-empty domain seeding, multi-trigger E-matching, and automatic finite-Herbrand EPR grounding (with raised instantiation budget)."
- Holds when Lion is run: rule `smt-never-false-sat-on-incomplete-theories` holds. "Fix SMT soundness and E-matching performance in `specs/smt.lion.json` so `proof/smt` returns `{ satisfiable: false, proved: false, unknown: true }` with `reason: "quantifiers"` or `"incomplete-theory"` whenever unrefuted `forall` axioms or dropped non-SOS nonlinear constraints remain, prunes redundant sub-triggers in `triggersForAxiom`, and restricts `shareArithEqualitiesToEuf` to variables that participate in non-trivial arithmetic constraints."
- Holds when Lion is run: rule `proof-valid-verifies-chase-existential-same` holds. "Fix `specs/proof.lion.json` so `proof/valid?` accepts `{ same: [a, b] }` nodes when `sameValue(a, b)` or when at least one side is a well-formed existential unknown `["some", "?var", goal]` while still rejecting forged equalities between distinct concrete values."
- Holds when Lion is run: rule `smt-supports-fof-predicates-skolem-multitrigger-epr` holds. "Extend `proof/smt` in `specs/smt.lion.json` and `specs/smt-theories.lion.json` with direct uninterpreted predicate atoms (`["P", "a"]`), NNF + functional Skolemization under `forall`, non-empty domain seeding, multi-trigger E-matching, and automatic finite-Herbrand EPR grounding (with raised instantiation budget)."
- Holds when Lion is run: rule `tptp-suite-tracked-in-capability` holds. "Add property-based tests and a permanent `packages/metrics/suites/tptp/` capability suite covering CNF, EPR (`PUZ001+1`), FOF (`SYN387+1` and Horn transitivity), TFA/SWV, and KRS existential chase, and document the new capabilities in `docs-model/`."

<a id="smt-fof-epr-quantifier-engine"></a>

## smt-fof-epr-quantifier-engine

Now: `predicates-functional-skolem-multitrigger-epr-in-dpllt`.

- 2026-12-01 `smt-fof-epr-quantifier-engine`: `predicates-functional-skolem-multitrigger-epr-in-dpllt` over `separate-superposition-prover`: "Extend `proof/smt` in `specs/smt.lion.json` and `specs/smt-theories.lion.json` with direct uninterpreted predicate atoms (`["P", "a"]`), NNF + functional Skolemization under `forall`, non-empty domain seeding, multi-trigger E-matching, and automatic finite-Herbrand EPR grounding (with raised instantiation budget)." (`tptp-smt-soundness-and-fof-epr.json`)

<a id="smt-sound-unknown-and-ematch-pruning"></a>

## smt-sound-unknown-and-ematch-pruning

Now: `sound-unknown-with-pruned-triggers-and-guarded-nelson-oppen`.

- 2026-12-01 `smt-sound-unknown-and-ematch-pruning`: `sound-unknown-with-pruned-triggers-and-guarded-nelson-oppen` over `optimistic-sat-on-incomplete-theories`: "Fix SMT soundness and E-matching performance in `specs/smt.lion.json` so `proof/smt` returns `{ satisfiable: false, proved: false, unknown: true }` with `reason: "quantifiers"` or `"incomplete-theory"` whenever unrefuted `forall` axioms or dropped non-SOS nonlinear constraints remain, prunes redundant sub-triggers in `triggersForAxiom`, and restricts `shareArithEqualitiesToEuf` to variables that participate in non-trivial arithmetic constraints." (`tptp-smt-soundness-and-fof-epr.json`)

<a id="bounded-egraph-equality-saturation-for-ueq"></a>

## bounded-egraph-equality-saturation-for-ueq

Now: `bidirectional-egraph-saturation-with-axiom-bound-certificates`.

- 2026-12-01 `bounded-egraph-equality-saturation-for-ueq`: `bidirectional-egraph-saturation-with-axiom-bound-certificates` over `separate-superposition-prover`, `unbound-rewrite-ruledefs`: "Extend `specs/euf.lion.json` and `specs/smt.lion.json` with bounded E-graph equality saturation (`saturate` with bidirectional unit-equality rule extraction, rule constant interning, bounded unary/binary operator seeding, and early stopping on disequality refutation), and enforce axiom binding for `congruence` `ruleDefs` inside `checkSingleDpllTLemma` so forged rewrite rules in `dpll-t` certificates are rejected by `proof/valid?`." (`tptp-epr-fnt-and-ueq-saturation.json`)

<a id="tptp-epr-fnt-and-ueq-saturation"></a>

### Complete EPR finite-Herbrand satisfiability (FNT) and bounded E-graph equality saturation (UEQ)

Recorded 2026-12-01 in `history/notes/tptp-epr-fnt-and-ueq-saturation.json`.

**Context.** After adding SMT soundness (`unknown` on incomplete theories), uninterpreted predicates, functional Skolemization, and multi-trigger E-matching, `proof/smt` still leaves two major TPTP divisions unaddressed: (1) FNT (CounterSatisfiable / non-theorems) in the Effectively Propositional (EPR) fragment, because `proof/smt` returns `unknown: true` whenever any `forall` axiom is present even when the formula is function-free and exhaustively groundable over its finite Herbrand universe; and (2) UEQ (Unit Equality) benchmarks such as `GRP001-1` (`x * x = e => a * b = b * a`), because `EGraph.ematch` only applies rewrite rules in one direction without bidirectional orientation, constant interning, or bounded operator seeding, and `checkDpllTCertificate` does not yet bind `congruence` `ruleDefs` back to `proof.axioms`.

**Decision.** Extend `specs/smt.lion.json` with a complete finite-Herbrand decision procedure for function-free EPR formulas (`isFunctionFreeEpr` + exhaustive `cartesianSubsts` grounding over all Herbrand constants up to `MAX_FORALL_INSTANCES`), certifying `satisfiable: true` with concrete predicate valuations in `model` when `eprComplete` holds while keeping `unknown: true` whenever function symbols or budget limits prevent exhaustive grounding. Extend `specs/euf.lion.json` and `specs/smt.lion.json` with bounded E-graph equality saturation (`saturate` with bidirectional unit-equality rule extraction, rule constant interning, bounded unary/binary operator seeding, and early stopping on disequality refutation), and enforce axiom binding for `congruence` `ruleDefs` inside `checkSingleDpllTLemma` so forged rewrite rules in `dpll-t` certificates are rejected by `proof/valid?`. Add property-based tests, expand `packages/metrics/suites/tptp/` with EPR FNT and UEQ `GRP001-1` tasks, and update `docs-model/`.

**Consequences.** `proof/smt` becomes a sound and complete decision procedure for bounded function-free EPR (certifying both UNSAT theorems with `dpll-t` proofs and SAT non-theorems with concrete finite models), proves unit-equality benchmarks like `GRP001-1` with axiom-bound kernel-verified `congruence` + `rup` certificates, rejects tampered `ruleDefs` in `proof/valid?`, and tracks FNT and UEQ coverage in `bun run capability`.

**Alternatives considered.**

- Add a standalone Mace4-style finite model finder and a separate superposition/Knuth-Bendix prover alongside `proof/smt`. Extending Lion's existing DPLL(T) loop with EPR completeness and extending Lion's existing proof-producing `EGraph` with bounded equality saturation keeps one unified solver and one trusted proof kernel (`proof/valid?`).
- Allow `congruence` `ruleDefs` in `dpll-t` certificates without checking them against `proof.axioms`. Unbound `ruleDefs` would allow a forged `dpll-t` proof to invent arbitrary rewrite rules not stated by the formula's axioms.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `complete-epr-finite-herbrand-decision`: `exhaustive-herbrand-grounding-for-function-free-epr`. "Extend `specs/smt.lion.json` with a complete finite-Herbrand decision procedure for function-free EPR formulas (`isFunctionFreeEpr` + exhaustive `cartesianSubsts` grounding over all Herbrand constants up to `MAX_FORALL_INSTANCES`), certifying `satisfiable: true` with concrete predicate valuations in `model` when `eprComplete` holds while keeping `unknown: true` whenever function symbols or budget limits prevent exhaustive grounding."
- Stated, not checked by running Lion: decided `bounded-egraph-equality-saturation-for-ueq`: `bidirectional-egraph-saturation-with-axiom-bound-certificates`. "Extend `specs/euf.lion.json` and `specs/smt.lion.json` with bounded E-graph equality saturation (`saturate` with bidirectional unit-equality rule extraction, rule constant interning, bounded unary/binary operator seeding, and early stopping on disequality refutation), and enforce axiom binding for `congruence` `ruleDefs` inside `checkSingleDpllTLemma` so forged rewrite rules in `dpll-t` certificates are rejected by `proof/valid?`."
- Holds when Lion is run: rule `smt-decides-function-free-epr-sat-and-unsat` holds. "Extend `specs/smt.lion.json` with a complete finite-Herbrand decision procedure for function-free EPR formulas (`isFunctionFreeEpr` + exhaustive `cartesianSubsts` grounding over all Herbrand constants up to `MAX_FORALL_INSTANCES`), certifying `satisfiable: true` with concrete predicate valuations in `model` when `eprComplete` holds while keeping `unknown: true` whenever function symbols or budget limits prevent exhaustive grounding."
- Holds when Lion is run: rule `smt-ueq-equality-saturation-axiom-bound` holds. "Extend `specs/euf.lion.json` and `specs/smt.lion.json` with bounded E-graph equality saturation (`saturate` with bidirectional unit-equality rule extraction, rule constant interning, bounded unary/binary operator seeding, and early stopping on disequality refutation), and enforce axiom binding for `congruence` `ruleDefs` inside `checkSingleDpllTLemma` so forged rewrite rules in `dpll-t` certificates are rejected by `proof/valid?`."
- Holds when Lion is run: rule `tptp-suite-covers-fnt-and-ueq` holds. "Add property-based tests, expand `packages/metrics/suites/tptp/` with EPR FNT and UEQ `GRP001-1` tasks, and update `docs-model/`."

<a id="complete-epr-finite-herbrand-decision"></a>

## complete-epr-finite-herbrand-decision

Now: `exhaustive-herbrand-grounding-for-function-free-epr`.

- 2026-12-01 `complete-epr-finite-herbrand-decision`: `exhaustive-herbrand-grounding-for-function-free-epr` over `always-unknown-on-forall`, `separate-mace4-model-finder`: "Extend `specs/smt.lion.json` with a complete finite-Herbrand decision procedure for function-free EPR formulas (`isFunctionFreeEpr` + exhaustive `cartesianSubsts` grounding over all Herbrand constants up to `MAX_FORALL_INSTANCES`), certifying `satisfiable: true` with concrete predicate valuations in `model` when `eprComplete` holds while keeping `unknown: true` whenever function symbols or budget limits prevent exhaustive grounding." (`tptp-epr-fnt-and-ueq-saturation.json`)

<a id="additive-relation-evolution-syntax"></a>

## additive-relation-evolution-syntax

Now: `relation-backfill-option`.

- 2026-12-01 `additive-relation-evolution-syntax`: `relation-backfill-option` over `separate-relation-evolve-special-form`: "monotonic additive `relation` evolution via the `backfill` option (`specs/database.lion.json` + `specs/sf-logic.lion.json`)" (`autofa-adoption.json`)

<a id="autofa-adoption"></a>

### Adopt NVIDIA AutoFA mechanisms across metrics, core specs, and CLI ingestion

Recorded 2026-12-01 in `history/notes/autofa-adoption.json`.

**Context.** The `auto-fa` research run (`research/runs/auto-fa/report.md`, 95 steps, 1,761/1,761 quotes verified at `4206022`) proved that Lion already expresses AutoFA's content-addressed three-valued claim contracts, exact rational association statistics, Pareto dominance, earliest-unrecovered taxonomy attribution, and native passage localisation, while identifying five missing Stage 1 mechanisms: (1) upgrading `@lionlang/metrics` beyond substring-only `agent-errors.json` to statistical passing-vs-failing failure analysis with exact rational Fisher p-values, `ppv@π₀`, model-vs-harness taxonomy, and exposure-tracked confirmation; (2) preflight eval-gaming and contaminated-pass screening; (3) bounded/ReDoS-safe regex matching and behavioral-proxy detector linting in `@lionlang/core` specs; (4) monotonic additive relation evolution with typed backfills (`relation` `backfill` option) in `@lionlang/core` specs; and (5) non-aborting typed ingestion completeness findings (`LOSS` vs diagnostics including `unchecked`) in `@lionlang/cli`.

**Decision.** Implement all five mechanisms across three sequential waves while keeping Lion's core minimal and spec-verified: (Wave 1) add a Lion-native failure-analysis and preflight-cheating engine (`packages/metrics/src/failure-analysis.json` and `packages/metrics/src/failure-analysis.ts`) integrated with `corpus-agents.ts` and `skill-eval.ts`; (Wave 2) add a verified pure regex-safety kernel (`specs/regex-safety-kernel.lion.json`), ReDoS guard + optional `{ maxLength }` budget on `string/matches?`/`string/match`/`string/matchAll` (`specs/mod-string.lion.json`), a `proxy-length-rule` lint in `specs/analysis-lint.lion.json`, and monotonic additive `relation` evolution via the `backfill` option (`specs/database.lion.json` + `specs/sf-logic.lion.json`), regenerating core TypeScript with `bun run extract --changed`; and (Wave 3) add non-aborting declarative ingestion completeness findings (`packages/cli/src/ingest.ts`, `packages/cli/src/ingest-rules.json`, and `lion ingest`) separating `loss` (`missing`, `coverage`, `unread`, `unreadable`, `unbacked`) from `diagnostic` (`contested`, `orphan`, `unchecked`).

**Consequences.** Agent capability and skill-eval runs gain exact rational statistical failure diagnostics, model-vs-harness attribution, task-exposure separation, and cheating screening written in Lion itself; untrusted or agent-authored regexes cannot trigger catastrophic backtracking hangs and bare length-proxy detector rules are flagged by `lion check`; long-lived Lion databases and journals can add relation columns and widen keys with typed non-null backfills without rewriting history; and declarative CLI imports report data loss and silently skipped `unchecked` constraints as queryable Lion facts without dropping valid rows.

**Alternatives considered.**

- Introduce a new `relation/evolve` special form instead of extending `relation` with a `backfill` option. Reusing Lion's existing `relation` form with an optional `backfill` record avoids adding a new special form, keeps snapshots uniform, and preserves idempotent re-declaration when columns and options match.
- Port AutoFA's Python regex timeout sandbox using worker threads inside `@lionlang/core`. Lion core must remain pure, synchronous, deterministic, and portable to browser workers; static star-height/nested-quantifier analysis in a verified Lion kernel plus an explicit `{ maxLength }` budget eliminates catastrophic backtracking with zero thread or OS overhead.
- Rewrite `packages/metrics` failure analysis in TypeScript instead of Lion JSON. Writing the contingency, exact rational Fisher test, taxonomy, exposure-tracking, and cheating rules in Lion (`failure-analysis.json`) dogfoods Lion's exact arithmetic and Datalog engine directly and keeps rules inspectable and queryable.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `autofa-metrics-in-lion`: `lion-native-failure-analysis-and-cheating-screen`. "add a Lion-native failure-analysis and preflight-cheating engine (`packages/metrics/src/failure-analysis.json` and `packages/metrics/src/failure-analysis.ts`) integrated with `corpus-agents.ts` and `skill-eval.ts`"
- Stated, not checked by running Lion: decided `bounded-regex-and-proxy-lint`: `verified-static-redos-kernel-and-maxlength-option`. "add a verified pure regex-safety kernel (`specs/regex-safety-kernel.lion.json`), ReDoS guard + optional `{ maxLength }` budget on `string/matches?`/`string/match`/`string/matchAll` (`specs/mod-string.lion.json`), a `proxy-length-rule` lint in `specs/analysis-lint.lion.json`"
- Stated, not checked by running Lion: decided `additive-relation-evolution-syntax`: `relation-backfill-option`. "monotonic additive `relation` evolution via the `backfill` option (`specs/database.lion.json` + `specs/sf-logic.lion.json`)"
- Stated, not checked by running Lion: decided `declarative-ingestion-findings`: `non-aborting-typed-findings-relation`. "add non-aborting declarative ingestion completeness findings (`packages/cli/src/ingest.ts`, `packages/cli/src/ingest-rules.json`, and `lion ingest`) separating `loss` (`missing`, `coverage`, `unread`, `unreadable`, `unbacked`) from `diagnostic` (`contested`, `orphan`, `unchecked`)"
- Holds when Lion is run: rule `metrics-statistical-failure-analysis` holds. "add a Lion-native failure-analysis and preflight-cheating engine (`packages/metrics/src/failure-analysis.json` and `packages/metrics/src/failure-analysis.ts`) integrated with `corpus-agents.ts` and `skill-eval.ts`"
- Holds when Lion is run: rule `regex-redos-guard-and-proxy-lint` holds. "add a verified pure regex-safety kernel (`specs/regex-safety-kernel.lion.json`), ReDoS guard + optional `{ maxLength }` budget on `string/matches?`/`string/match`/`string/matchAll` (`specs/mod-string.lion.json`), a `proxy-length-rule` lint in `specs/analysis-lint.lion.json`"
- Holds when Lion is run: rule `monotonic-additive-relation-evolution` holds. "monotonic additive `relation` evolution via the `backfill` option (`specs/database.lion.json` + `specs/sf-logic.lion.json`)"
- Holds when Lion is run: rule `declarative-ingestion-completeness-findings` holds. "add non-aborting declarative ingestion completeness findings (`packages/cli/src/ingest.ts`, `packages/cli/src/ingest-rules.json`, and `lion ingest`) separating `loss` (`missing`, `coverage`, `unread`, `unreadable`, `unbacked`) from `diagnostic` (`contested`, `orphan`, `unchecked`)"

<a id="autofa-metrics-in-lion"></a>

## autofa-metrics-in-lion

Now: `lion-native-failure-analysis-and-cheating-screen`.

- 2026-12-01 `autofa-metrics-in-lion`: `lion-native-failure-analysis-and-cheating-screen` over `typescript-only-error-counters`, `substring-only-agent-errors`: "add a Lion-native failure-analysis and preflight-cheating engine (`packages/metrics/src/failure-analysis.json` and `packages/metrics/src/failure-analysis.ts`) integrated with `corpus-agents.ts` and `skill-eval.ts`" (`autofa-adoption.json`)

<a id="bounded-regex-and-proxy-lint"></a>

## bounded-regex-and-proxy-lint

Now: `verified-static-redos-kernel-and-maxlength-option`.

- 2026-12-01 `bounded-regex-and-proxy-lint`: `verified-static-redos-kernel-and-maxlength-option` over `worker-thread-regex-timeout`: "add a verified pure regex-safety kernel (`specs/regex-safety-kernel.lion.json`), ReDoS guard + optional `{ maxLength }` budget on `string/matches?`/`string/match`/`string/matchAll` (`specs/mod-string.lion.json`), a `proxy-length-rule` lint in `specs/analysis-lint.lion.json`" (`autofa-adoption.json`)

<a id="declarative-ingestion-findings"></a>

## declarative-ingestion-findings

Now: `non-aborting-typed-findings-relation`.

- 2026-12-01 `declarative-ingestion-findings`: `non-aborting-typed-findings-relation` over `hard-aborting-invariants-only`: "add non-aborting declarative ingestion completeness findings (`packages/cli/src/ingest.ts`, `packages/cli/src/ingest-rules.json`, and `lion ingest`) separating `loss` (`missing`, `coverage`, `unread`, `unreadable`, `unbacked`) from `diagnostic` (`contested`, `orphan`, `unchecked`)" (`autofa-adoption.json`)

<a id="deep-query-in-assuming-and-ergonomic-diagnostics"></a>

## deep-query-in-assuming-and-ergonomic-diagnostics

Now: `emit-question-for-query-plus-aggregate-lint-cross-module-suggestions-and-refines-arity-check`.

- 2026-12-01 `deep-query-in-assuming-and-ergonomic-diagnostics`: `emit-question-for-query-plus-aggregate-lint-cross-module-suggestions-and-refines-arity-check` over `lint-only-warning-for-query-in-assuming`: "Integrate `query` deeply via `emitQuestion` and `askDatabase` in `specs/sf-logic.lion.json`, `specs/database.lion.json`, and `specs/terms.lion.json` so `query` evaluates hypothetically inside `assuming` (and rules/`find`) just like `find`; add a static lint in `specs/analysis-lint.lion.json` warning when a relation mixes aggregate and non-aggregate rules; add cross-module suffix suggestions for unknown symbols in known stdlib modules in `specs/bf-primitive.lion.json` and `specs/edit-distance-kernel.lion.json`; and validate `proof/refines` `step` arity upfront in `specs/temporal.lion.json`." (`dev-ergonomics-and-tooling.json`)

<a id="dev-ergonomics-and-tooling"></a>

### Developer ergonomics, extraction safety, deep query-in-assuming integration, and fast verification tooling

Recorded 2026-12-01 in `history/notes/dev-ergonomics-and-tooling.json`.

**Context.** Real-world feature work across `@lionlang/core`, `@lionlang/cli`, `@lionlang/agent`, and `specs/*.lion.json` surfaced five high-friction bottlenecks: (1) `bun run extract` overwrote `packages/core/src/*.ts` without syntax-checking emitted TypeScript or rejecting invalid operators (`!=`) or bare statement roots (`if`), allowing a broken spec to brick the self-hosted extractor, while `packages/metrics/src/code.ts` reported nested `Effect.gen` closures as `(anonymous)` during complexity ceiling checks; (2) `query` evaluated eagerly inside `assuming` instead of emitting a `LogicForm` like `find`, mixing an `aggregate/*` rule with a non-aggregate fallback rule on the same relation had no static lint, unbound names inside known stdlib modules (such as `value/to-string`) lacked cross-module suffix suggestions, and `proof/refines` gave opaque errors when `step` had the wrong arity; (3) `bun run history write` and `check` spent 34s spawning 1,300+ redundant `git show` processes for immutable commits and 155s re-evaluating 13 invariants across intermediate steps, `build-docs.ts` flaked on cold-JIT CPU load against `SLOW_EXAMPLE_MS`, `turbo.json` lacked `outputs` for `@lionlang/site-runtime#build`, and fresh git worktrees lacked a shared `affected` reach map; (4) rebasing across worktrees repeatedly required regenerating generated artifacts and exact-file probes in `history/research/probes.json` broke when tools moved between files in the same package; and (5) `AGENTS.md` did not ask agents to report development friction and actionable Lion improvements upon finishing work.

**Decision.** Harden self-hosted extraction in `packages/metrics/src/extract-ts.ts`, `packages/metrics/src/extract-ts-core.ts`, `specs/lion-compiler.lion.json`, and `packages/metrics/src/code.ts` with atomic syntax-checked writes, upfront validation rejecting invalid operators like `!=`, bare statement-root compilation (`if`/`while`/`for-of`/`for-range`/`for`/`switch`/`try`) in both Stage 0 and Stage 1, inline core complexity ceiling diagnostics, and enclosing-function naming for anonymous closures. Integrate `query` deeply via `emitQuestion` and `askDatabase` in `specs/sf-logic.lion.json`, `specs/database.lion.json`, and `specs/terms.lion.json` so `query` evaluates hypothetically inside `assuming` (and rules/`find`) just like `find`; add a static lint in `specs/analysis-lint.lion.json` warning when a relation mixes aggregate and non-aggregate rules; add cross-module suffix suggestions for unknown symbols in known stdlib modules in `specs/bf-primitive.lion.json` and `specs/edit-distance-kernel.lion.json`; and validate `proof/refines` `step` arity upfront in `specs/temporal.lion.json`. Speed up verification loops by caching immutable commit sources in `packages/history/src/research.ts` and batching invariant checks once at the end of `runSteps` in `packages/history/src/model.ts`, warming up and retrying cold timing spikes in `packages/site-runtime/build-docs.ts` while declaring `@lionlang/site-runtime#build` outputs in `turbo.json`, and resolving a shared cross-worktree reach map via `git rev-parse --git-common-dir` in `packages/metrics/src/reach.ts`. Add a unified `bun run regen` script in `package.json`, add glob pattern support to `repo/files` in `packages/history/src/repo.ts`, and update `docs-model/repo/agents.json` (regenerating `AGENTS.md` under 200 lines) to instruct agents to report their highest development friction and Lion improvement ideas at the end of every task.

**Consequences.** A malformed spec can no longer overwrite or brick the self-hosted extractor, bare statement roots compile cleanly at the exact Stage 1 === Stage 2 === Stage 0 fixed point, and complexity diagnostics identify their enclosing function or method. `query` inside `assuming` evaluates against the hypothetical database consistently with `find` and plain code, `lion check` flags mixed aggregate/non-aggregate relations, unknown symbols in known modules suggest cross-module matches without affecting unknown-prefix plain strings, and `proof/refines` reports step-arity mismatches clearly. `@lionlang/history` builds run over an order of magnitude faster, `build-docs.ts` no longer flakes on cold JIT load, `turbo` caches `@lionlang/site-runtime#build`, worktrees share the `affected` reach map, `bun run regen` refreshes generated outputs in one command, glob probes survive intra-package refactors, and every agent response surfaces actionable Lion friction.

**Alternatives considered.**

- Only lint `query` inside `assuming` as a warning instead of making `query` suspend via `emitQuestion`. Leaving `query` eager inside `assuming` would keep an unnecessary semantic exception between `query` and `find`, violating Lion's deep-integration principle.
- Remove `SLOW_EXAMPLE_MS` from `build-docs.ts` or stop committing `docs/` to `main`. Both are intentional constraints protecting browser responsiveness and GitHub Pages hosting; warming up JIT with a retry preserves the 400 ms budget without flakes, and `bun run regen` removes rebase toil without changing deployment.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `hardened-atomic-extraction-and-diagnostics`: `atomic-syntax-checked-extraction-with-statement-roots-and-enclosing-names`. "Harden self-hosted extraction in `packages/metrics/src/extract-ts.ts`, `packages/metrics/src/extract-ts-core.ts`, `specs/lion-compiler.lion.json`, and `packages/metrics/src/code.ts` with atomic syntax-checked writes, upfront validation rejecting invalid operators like `!=`, bare statement-root compilation (`if`/`while`/`for-of`/`for-range`/`for`/`switch`/`try`) in both Stage 0 and Stage 1, inline core complexity ceiling diagnostics, and enclosing-function naming for anonymous closures."
- Stated, not checked by running Lion: decided `deep-query-in-assuming-and-ergonomic-diagnostics`: `emit-question-for-query-plus-aggregate-lint-cross-module-suggestions-and-refines-arity-check`. "Integrate `query` deeply via `emitQuestion` and `askDatabase` in `specs/sf-logic.lion.json`, `specs/database.lion.json`, and `specs/terms.lion.json` so `query` evaluates hypothetically inside `assuming` (and rules/`find`) just like `find`; add a static lint in `specs/analysis-lint.lion.json` warning when a relation mixes aggregate and non-aggregate rules; add cross-module suffix suggestions for unknown symbols in known stdlib modules in `specs/bf-primitive.lion.json` and `specs/edit-distance-kernel.lion.json`; and validate `proof/refines` `step` arity upfront in `specs/temporal.lion.json`."
- Stated, not checked by running Lion: decided `fast-deterministic-verification-loops`: `cached-commit-sources-batched-invariants-warmed-docs-and-shared-reach-map`. "Speed up verification loops by caching immutable commit sources in `packages/history/src/research.ts` and batching invariant checks once at the end of `runSteps` in `packages/history/src/model.ts`, warming up and retrying cold timing spikes in `packages/site-runtime/build-docs.ts` while declaring `@lionlang/site-runtime#build` outputs in `turbo.json`, and resolving a shared cross-worktree reach map via `git rev-parse --git-common-dir` in `packages/metrics/src/reach.ts`."
- Stated, not checked by running Lion: decided `regen-workflow-glob-probes-and-friction-feedback`: `one-command-regen-glob-repo-files-and-agents-friction-prompt`. "Add a unified `bun run regen` script in `package.json`, add glob pattern support to `repo/files` in `packages/history/src/repo.ts`, and update `docs-model/repo/agents.json` (regenerating `AGENTS.md` under 200 lines) to instruct agents to report their highest development friction and Lion improvement ideas at the end of every task."
- Holds when Lion is run: rule `extract-validates-syntax-and-complexity-before-atomic-write` holds. "Harden self-hosted extraction in `packages/metrics/src/extract-ts.ts`, `packages/metrics/src/extract-ts-core.ts`, `specs/lion-compiler.lion.json`, and `packages/metrics/src/code.ts` with atomic syntax-checked writes, upfront validation rejecting invalid operators like `!=`, bare statement-root compilation (`if`/`while`/`for-of`/`for-range`/`for`/`switch`/`try`) in both Stage 0 and Stage 1, inline core complexity ceiling diagnostics, and enclosing-function naming for anonymous closures."
- Holds when Lion is run: rule `query-in-assuming-and-diagnostic-ergonomics` holds. "Integrate `query` deeply via `emitQuestion` and `askDatabase` in `specs/sf-logic.lion.json`, `specs/database.lion.json`, and `specs/terms.lion.json` so `query` evaluates hypothetically inside `assuming` (and rules/`find`) just like `find`; add a static lint in `specs/analysis-lint.lion.json` warning when a relation mixes aggregate and non-aggregate rules; add cross-module suffix suggestions for unknown symbols in known stdlib modules in `specs/bf-primitive.lion.json` and `specs/edit-distance-kernel.lion.json`; and validate `proof/refines` `step` arity upfront in `specs/temporal.lion.json`."
- Holds when Lion is run: rule `fast-verification-loops-and-shared-reach-map` holds. "Speed up verification loops by caching immutable commit sources in `packages/history/src/research.ts` and batching invariant checks once at the end of `runSteps` in `packages/history/src/model.ts`, warming up and retrying cold timing spikes in `packages/site-runtime/build-docs.ts` while declaring `@lionlang/site-runtime#build` outputs in `turbo.json`, and resolving a shared cross-worktree reach map via `git rev-parse --git-common-dir` in `packages/metrics/src/reach.ts`."
- Holds when Lion is run: rule `regen-glob-probes-and-agents-friction-reflection` holds. "Add a unified `bun run regen` script in `package.json`, add glob pattern support to `repo/files` in `packages/history/src/repo.ts`, and update `docs-model/repo/agents.json` (regenerating `AGENTS.md` under 200 lines) to instruct agents to report their highest development friction and Lion improvement ideas at the end of every task."

<a id="fast-deterministic-verification-loops"></a>

## fast-deterministic-verification-loops

Now: `cached-commit-sources-batched-invariants-warmed-docs-and-shared-reach-map`.

- 2026-12-01 `fast-deterministic-verification-loops`: `cached-commit-sources-batched-invariants-warmed-docs-and-shared-reach-map` over `removing-browser-budget-or-rebuilding-from-scratch`: "Speed up verification loops by caching immutable commit sources in `packages/history/src/research.ts` and batching invariant checks once at the end of `runSteps` in `packages/history/src/model.ts`, warming up and retrying cold timing spikes in `packages/site-runtime/build-docs.ts` while declaring `@lionlang/site-runtime#build` outputs in `turbo.json`, and resolving a shared cross-worktree reach map via `git rev-parse --git-common-dir` in `packages/metrics/src/reach.ts`." (`dev-ergonomics-and-tooling.json`)

<a id="hardened-atomic-extraction-and-diagnostics"></a>

## hardened-atomic-extraction-and-diagnostics

Now: `atomic-syntax-checked-extraction-with-statement-roots-and-enclosing-names`.

- 2026-12-01 `hardened-atomic-extraction-and-diagnostics`: `atomic-syntax-checked-extraction-with-statement-roots-and-enclosing-names` over `unchecked-in-place-overwrite-with-anonymous-complexity-reports`: "Harden self-hosted extraction in `packages/metrics/src/extract-ts.ts`, `packages/metrics/src/extract-ts-core.ts`, `specs/lion-compiler.lion.json`, and `packages/metrics/src/code.ts` with atomic syntax-checked writes, upfront validation rejecting invalid operators like `!=`, bare statement-root compilation (`if`/`while`/`for-of`/`for-range`/`for`/`switch`/`try`) in both Stage 0 and Stage 1, inline core complexity ceiling diagnostics, and enclosing-function naming for anonymous closures." (`dev-ergonomics-and-tooling.json`)

<a id="regen-workflow-glob-probes-and-friction-feedback"></a>

## regen-workflow-glob-probes-and-friction-feedback

Now: `one-command-regen-glob-repo-files-and-agents-friction-prompt`.

- 2026-12-01 `regen-workflow-glob-probes-and-friction-feedback`: `one-command-regen-glob-repo-files-and-agents-friction-prompt` over `dropping-committed-docs-from-main`: "Add a unified `bun run regen` script in `package.json`, add glob pattern support to `repo/files` in `packages/history/src/repo.ts`, and update `docs-model/repo/agents.json` (regenerating `AGENTS.md` under 200 lines) to instruct agents to report their highest development friction and Lion improvement ideas at the end of every task." (`dev-ergonomics-and-tooling.json`)

<a id="datomic-datascript-architecture"></a>

## datomic-datascript-architecture

Now: `db-stdlib-plus-transparent-engine-upgrades`.

- 2026-12-01 `datomic-datascript-architecture`: `db-stdlib-plus-transparent-engine-upgrades` over `universal-eavt-replacement`, `new-special-forms`: "Expose Datomic and DataScript database capabilities through a cohesive `db/*` standard library module (`db/pull`, `db/tx-log`, `db/tx-range`, `db/tx-data`, `db/history`, `db/as-of`, `db/since`, `db/filter`, `db/excisions`), opt-in `query` `{"stats": true}`, per-relation `{"history": false}`, and transparent engine/journal upgrades" (`datomic-datascript-architecture.json`)

<a id="datomic-datascript-architecture"></a>

### Adopt Datomic and DataScript mechanisms over Lion's n-ary relations: db/* pull, temporal views, reified transactions, filter views, excision, ordered range indexes, lazy Prolly restore, TxReport deltas, and query-stats

Recorded 2026-12-01 in `history/notes/datomic-datascript-architecture.json`.

**Context.** Deep research run `datomic` (steps 80-dt-frame through 84-dt-datascript) weighed twelve Datomic and DataScript mechanisms against Lion probes. Lion already matches or surpasses Datomic/DataScript on speculative counterfactuals (`assuming`), n-ary structural schemas, Generic Join, incremental maintenance (`weights.ts`), SWMR `ReadReplica`, CoW `ForkedJournalStore`, and querying plain collections (`in`). However, probes exposed six concrete gaps: selective range queries scan every row (`14.43 ms` vs `0.10 ms` hash lookup at N=20,000), `openJournal` eagerly reads all 159 Prolly blocks before any query runs, `JournalEntry.meta` and transaction history are invisible to Datalog, `CommitResult` lacks `txData` and `watchQuery` re-runs on unrelated relation writes, `query` lacks per-clause `stats`, and `retract` + `compact()` leaves retracted PII in WAL history.

**Decision.** Expose Datomic and DataScript database capabilities through a cohesive `db/*` standard library module (`db/pull`, `db/tx-log`, `db/tx-range`, `db/tx-data`, `db/history`, `db/as-of`, `db/since`, `db/filter`, `db/excisions`), opt-in `query` `{"stats": true}`, per-relation `{"history": false}`, and transparent engine/journal upgrades: ordered sorted column indexes with comparison pushdown in `TupleSet`, lazy demand-paged Prolly checkpoint restore (`loadDatabaseFromProlly`), structured `TxReport` (`txData`, `touchedRelations`) + relation-scoped `watchQuery` and `listen`, and audit-preserving `excise()`.

**Consequences.** Every Datomic/DataScript capability integrates deeply with Lion's existing n-ary typed relations, declared `references` foreign keys, `find`, `query`, `assuming`, and `safeStdlib` without adding new special forms or surrendering structural schemas. Present-time queries pay zero history penalty, selective range queries run in O(log N + k), `openJournal` reads zero fact blocks until queried, and `watchQuery` skips unrelated relation writes.

**Alternatives considered.**

- Replace Lion's n-ary typed relations with a universal schema-free EAVT triple store. Lion's n-ary relations already express EAVT datoms natively when needed, whereas a universal triple store surrenders Lion's automatic structural `schema` enforcement and SMT verification over typed columns.
- Add separate special forms for pull, as-of, since, history, and filter. A `db/*` library namespace using standard Scheme thunks for scoped views (`db/as-of`, `db/since`, `db/filter`) adds zero new special forms, composes inside plain code, `find`, `query`, and rules, and keeps semantic complexity minimal.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `datomic-datascript-architecture`: `db-stdlib-plus-transparent-engine-upgrades`. "Expose Datomic and DataScript database capabilities through a cohesive `db/*` standard library module (`db/pull`, `db/tx-log`, `db/tx-range`, `db/tx-data`, `db/history`, `db/as-of`, `db/since`, `db/filter`, `db/excisions`), opt-in `query` `{"stats": true}`, per-relation `{"history": false}`, and transparent engine/journal upgrades"
- Holds when Lion is run: `db/excisions` exists. "db/excisions"
- Holds when Lion is run: `datomic-pull-projection` is `works`. "Every Datomic/DataScript capability integrates deeply with Lion's existing n-ary typed relations, declared `references` foreign keys, `find`, `query`, `assuming`, and `safeStdlib`"
- Holds when Lion is run: `datomic-reified-tx-and-temporal` is `works`. "Present-time queries pay zero history penalty"
- Holds when Lion is run: `datomic-predicate-filter-view` is `works`. "db/filter"
- Holds when Lion is run: `datomic-query-stats-option` is `works`. "opt-in `query` `{"stats": true}`"
- Holds when Lion is run: `datomic-range-index-pushdown` is `works`. "selective range queries run in O(log N + k)"
- Holds when Lion is run: `db/pull` exists. "db/pull"
- Holds when Lion is run: `db/tx-log` exists. "db/tx-log"
- Holds when Lion is run: `db/tx-range` exists. "db/tx-range"
- Holds when Lion is run: `db/tx-data` exists. "db/tx-data"
- Holds when Lion is run: `db/history` exists. "db/history"
- Holds when Lion is run: `db/as-of` exists. "db/as-of"
- Holds when Lion is run: `db/since` exists. "db/since"
- Holds when Lion is run: `db/filter` exists. "db/filter"

<a id="extract-spec-call-arity-validation"></a>

## extract-spec-call-arity-validation

Now: `validate-local-and-imported-spec-call-arities-before-emit`.

- 2026-12-01 `extract-spec-call-arity-validation`: `validate-local-and-imported-spec-call-arities-before-emit` over `rely-only-on-tsc-after-emit`: "Extend `validateSpecExpressions` in `packages/metrics/src/extract-ts.ts` to resolve declared `[minArgs, maxArgs]` arities across local and `fromSpec`-imported spec functions (accounting for optional `?` params, default values, rest `...` params, and shadowed local/lambda bindings) and reject out-of-range positional calls before TypeScript emission." (`extract-arity-history-perf-and-behavioral-probes.json`)

<a id="extract-arity-history-perf-and-behavioral-probes"></a>

### Spec call-arity extraction guard, linear history page indexing, shared pre-commit reach map, and resilient behavioral probes

Recorded 2026-12-01 in `history/notes/extract-arity-history-perf-and-behavioral-probes.json`.

**Context.** After shipping `dev-ergonomics-and-tooling`, three concrete sources of friction remained in Lion's own tooling: (1) `validateSpecExpressions` in `packages/metrics/src/extract-ts.ts` rejected invalid operator heads (`!=`) but did not check positional argument counts against sibling or `fromSpec`-imported spec functions, allowing calls like `isForm(v, a, b, c, d, e)` to compile silently and fail later in `tsc` or drop trailing arguments at runtime; (2) `pagesOf` in `history/outputs.json` still took ~24-36 s (over half of `history write`/`check`) because `keyed` and `grouped` folded records with $O(N^2)$ `object/set` clones and `topicBlocks`/`decisionIndex` recomputed `homeOf` and `CHOICES` in an $O(T^2 \cdot R)$ nested loop (~12M interpreted iterations), while `.husky/pre-commit` only looked for `out/reach/map.json` (missing the shared `<git-common-dir>/lion-reach-map.json` in worktrees) and ran `bun run test --concurrency=1` where Bun consumed `--concurrency=1` instead of forwarding it to Turbo; and (3) several probes in `history/research/probes.json` (such as `docs-example-too-slow`, `new-grid-exception`, `mutation-not-caught`, and `pages.ts` probes) matched verbatim multi-line TypeScript snippets including local variable names and indentation, causing harmless refactors to fail `history check`.

**Decision.** Extend `validateSpecExpressions` in `packages/metrics/src/extract-ts.ts` to resolve declared `[minArgs, maxArgs]` arities across local and `fromSpec`-imported spec functions (accounting for optional `?` params, default values, rest `...` params, and shadowed local/lambda bindings) and reject out-of-range positional calls before TypeScript emission. Optimize `history/outputs.json` strictly behavior-preservingly by implementing `keyed` with `object/fromEntries`, `grouped` with $O(N \log N)$ index-preserving `array/sort` plus divide-and-conquer partitioning, and pre-indexed `TOPIC_RANK`, `RECORDS_HOME_IN`, `RECORDS_IN_TOPIC`, `CHOICES_BY_TOPIC`, `RELEASE_DATA`, and `RELEASE_DATE` tables; and update `.husky/pre-commit` to recognize `<git-common-dir>/lion-reach-map.json` and call `bunx turbo test --concurrency=1`. Upgrade brittle verbatim multi-line TypeScript snippet probes in `history/research/probes.json` to whitespace- and rename-resilient `string/matches?` or structural checks, and document this probe-authoring guideline in `docs-model/repo/guidelines.json` (regenerating `guidelines/recording-changes.md`).

**Consequences.** Positional arity mismatches across local and `fromSpec`-imported spec functions fail extraction in milliseconds with an explicit expected range before TypeScript generation. `history write` and `history check` produce byte-for-byte identical `CHANGELOG.md`, `DECISIONS.md`, and `docs/changelog.html` an order of magnitude faster, and `.husky/pre-commit` shares worktree reach maps and truly serializes fallback test runs. Upgrading verbatim multi-line TS probes eliminates false failures on local variable renames and formatting changes while keeping every model verdict identical.

**Alternatives considered.**

- Rewrite `pagesOf` from `history/outputs.json` into TypeScript instead of optimizing the Lion program. Lion dogfoods its own language for the project record; fixing the $O(N^2)$ and $O(T^2 \cdot R)$ algorithms in `history/outputs.json` keeps pages computed purely in Lion while removing the bottleneck.
- Rely solely on `tsc --noEmit` to catch spec call-arity mismatches. `tsc` runs much later in the loop and only catches errors after generated `.ts` files have already been written; validating arities upfront in `extract` fails atomically in milliseconds.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `extract-spec-call-arity-validation`: `validate-local-and-imported-spec-call-arities-before-emit`. "Extend `validateSpecExpressions` in `packages/metrics/src/extract-ts.ts` to resolve declared `[minArgs, maxArgs]` arities across local and `fromSpec`-imported spec functions (accounting for optional `?` params, default values, rest `...` params, and shadowed local/lambda bindings) and reject out-of-range positional calls before TypeScript emission."
- Holds when Lion is run: `probes-resilient-to-ts-renames` is `resilient`. "Upgrade brittle verbatim multi-line TypeScript snippet probes in `history/research/probes.json` to whitespace- and rename-resilient `string/matches?` or structural checks, and document this probe-authoring guideline in `docs-model/repo/guidelines.json` (regenerating `guidelines/recording-changes.md`)."
- Holds when Lion is run: `guidelines-document-resilient-probes` is `documented`. "Upgrade brittle verbatim multi-line TypeScript snippet probes in `history/research/probes.json` to whitespace- and rename-resilient `string/matches?` or structural checks, and document this probe-authoring guideline in `docs-model/repo/guidelines.json` (regenerating `guidelines/recording-changes.md`)."
- Stated, not checked by running Lion: decided `linear-history-outputs-and-shared-pre-commit-hook`: `from-entries-sort-partition-and-pre-indexed-topic-tables-in-lion-plus-shared-reach-pre-commit`. "Optimize `history/outputs.json` strictly behavior-preservingly by implementing `keyed` with `object/fromEntries`, `grouped` with $O(N \log N)$ index-preserving `array/sort` plus divide-and-conquer partitioning, and pre-indexed `TOPIC_RANK`, `RECORDS_HOME_IN`, `RECORDS_IN_TOPIC`, `CHOICES_BY_TOPIC`, `RELEASE_DATA`, and `RELEASE_DATE` tables; and update `.husky/pre-commit` to recognize `<git-common-dir>/lion-reach-map.json` and call `bunx turbo test --concurrency=1`."
- Stated, not checked by running Lion: decided `resilient-behavioral-and-structural-probes`: `regex-and-structural-probes-documented-in-guidelines`. "Upgrade brittle verbatim multi-line TypeScript snippet probes in `history/research/probes.json` to whitespace- and rename-resilient `string/matches?` or structural checks, and document this probe-authoring guideline in `docs-model/repo/guidelines.json` (regenerating `guidelines/recording-changes.md`)."
- Holds when Lion is run: rule `extract-validates-spec-call-arity` holds. "Extend `validateSpecExpressions` in `packages/metrics/src/extract-ts.ts` to resolve declared `[minArgs, maxArgs]` arities across local and `fromSpec`-imported spec functions (accounting for optional `?` params, default values, rest `...` params, and shadowed local/lambda bindings) and reject out-of-range positional calls before TypeScript emission."
- Holds when Lion is run: rule `history-pages-and-pre-commit-fast-paths` holds. "Optimize `history/outputs.json` strictly behavior-preservingly by implementing `keyed` with `object/fromEntries`, `grouped` with $O(N \log N)$ index-preserving `array/sort` plus divide-and-conquer partitioning, and pre-indexed `TOPIC_RANK`, `RECORDS_HOME_IN`, `RECORDS_IN_TOPIC`, `CHOICES_BY_TOPIC`, `RELEASE_DATA`, and `RELEASE_DATE` tables; and update `.husky/pre-commit` to recognize `<git-common-dir>/lion-reach-map.json` and call `bunx turbo test --concurrency=1`."
- Holds when Lion is run: rule `probes-avoid-brittle-verbatim-ts-snippets` holds. "Upgrade brittle verbatim multi-line TypeScript snippet probes in `history/research/probes.json` to whitespace- and rename-resilient `string/matches?` or structural checks, and document this probe-authoring guideline in `docs-model/repo/guidelines.json` (regenerating `guidelines/recording-changes.md`)."
- Holds when Lion is run: `extract-spec-call-arity-guard` is `checked`. "Extend `validateSpecExpressions` in `packages/metrics/src/extract-ts.ts` to resolve declared `[minArgs, maxArgs]` arities across local and `fromSpec`-imported spec functions (accounting for optional `?` params, default values, rest `...` params, and shadowed local/lambda bindings) and reject out-of-range positional calls before TypeScript emission."
- Holds when Lion is run: `history-pages-linear-indexing` is `indexed`. "Optimize `history/outputs.json` strictly behavior-preservingly by implementing `keyed` with `object/fromEntries`, `grouped` with $O(N \log N)$ index-preserving `array/sort` plus divide-and-conquer partitioning, and pre-indexed `TOPIC_RANK`, `RECORDS_HOME_IN`, `RECORDS_IN_TOPIC`, `CHOICES_BY_TOPIC`, `RELEASE_DATA`, and `RELEASE_DATE` tables; and update `.husky/pre-commit` to recognize `<git-common-dir>/lion-reach-map.json` and call `bunx turbo test --concurrency=1`."
- Holds when Lion is run: `pre-commit-shared-reach-and-serial-turbo` is `configured`. "Optimize `history/outputs.json` strictly behavior-preservingly by implementing `keyed` with `object/fromEntries`, `grouped` with $O(N \log N)$ index-preserving `array/sort` plus divide-and-conquer partitioning, and pre-indexed `TOPIC_RANK`, `RECORDS_HOME_IN`, `RECORDS_IN_TOPIC`, `CHOICES_BY_TOPIC`, `RELEASE_DATA`, and `RELEASE_DATE` tables; and update `.husky/pre-commit` to recognize `<git-common-dir>/lion-reach-map.json` and call `bunx turbo test --concurrency=1`."

<a id="linear-history-outputs-and-shared-pre-commit-hook"></a>

## linear-history-outputs-and-shared-pre-commit-hook

Now: `from-entries-sort-partition-and-pre-indexed-topic-tables-in-lion-plus-shared-reach-pre-commit`.

- 2026-12-01 `linear-history-outputs-and-shared-pre-commit-hook`: `from-entries-sort-partition-and-pre-indexed-topic-tables-in-lion-plus-shared-reach-pre-commit` over `rewrite-pages-in-typescript`: "Optimize `history/outputs.json` strictly behavior-preservingly by implementing `keyed` with `object/fromEntries`, `grouped` with $O(N \log N)$ index-preserving `array/sort` plus divide-and-conquer partitioning, and pre-indexed `TOPIC_RANK`, `RECORDS_HOME_IN`, `RECORDS_IN_TOPIC`, `CHOICES_BY_TOPIC`, `RELEASE_DATA`, and `RELEASE_DATE` tables; and update `.husky/pre-commit` to recognize `<git-common-dir>/lion-reach-map.json` and call `bunx turbo test --concurrency=1`." (`extract-arity-history-perf-and-behavioral-probes.json`)

<a id="resilient-behavioral-and-structural-probes"></a>

## resilient-behavioral-and-structural-probes

Now: `regex-and-structural-probes-documented-in-guidelines`.

- 2026-12-01 `resilient-behavioral-and-structural-probes`: `regex-and-structural-probes-documented-in-guidelines` over `verbatim-multiline-ts-snippet-probes`: "Upgrade brittle verbatim multi-line TypeScript snippet probes in `history/research/probes.json` to whitespace- and rename-resilient `string/matches?` or structural checks, and document this probe-authoring guideline in `docs-model/repo/guidelines.json` (regenerating `guidelines/recording-changes.md`)." (`extract-arity-history-perf-and-behavioral-probes.json`)

<a id="array-group-by-stdlib-primitive"></a>

## array-group-by-stdlib-primitive

Now: `add-linear-array-group-by-to-core-stdlib`.

- 2026-12-01 `array-group-by-stdlib-primitive`: `add-linear-array-group-by-to-core-stdlib` over `hand-rolled-recursive-partition-in-user-code`: "Add `array/group-by` (`["array/group-by", list, fn]`) to `@lionlang/core` in `specs/mod-array.lion.json`, integrate it with the interop grid (`packages/metrics/src/grid-cases.ts`), document it with a runnable example in `docs-model/pages/reference/standard-library.json`, and use it in `history/outputs.json`." (`probes-split-group-by-vitest-cache-and-reach-seed.json`)

<a id="probes-split-group-by-vitest-cache-and-reach-seed"></a>

### Biome JSON exclusion, per-area probes directory, array/group-by stdlib primitive, Vitest caching with load-aware workers, and automatic pre-commit reach-map seeding

Recorded 2026-12-01 in `history/notes/probes-split-group-by-vitest-cache-and-reach-seed.json`.

**Context.** Four concrete sources of friction remained across Lion's codebase and tooling: (1) `biome.jsonc` explicitly included JSON data files (`history/**/*.json`, `research/**/*.json`, `packages/agent/**/*.json`, `*.json`), causing Biome to check and warn on 1.1 MiB JSON data files like `history/research/probes.json`, while keeping all 752 probes in one monolithic file caused merge conflicts across parallel branches; (2) Lion's standard library lacked a linear `array/group-by` primitive (forcing `history/outputs.json` to implement a 120-line $O(N \log N)$ recursive sort-and-partition workaround); (3) all 8 workspace `vitest.config.ts` files lacked `fsModuleCache: true` (re-transforming modules on every run — ~35% of tracked test time) and spawned full-core worker pools even under heavy host CPU contention; and (4) fresh clones and worktrees had no reach map until someone ran `bun run affected --map` manually (while `.github/workflows/ci.yml` still invoked `bun run test --concurrency=1` where Bun swallowed `--concurrency=1`).

**Decision.** Remove JSON files from `biome.jsonc` so Biome checks only TypeScript, JavaScript, CSS, HTML, Markdown, and `biome.jsonc` (not JSON data/config files). Split `history/research/probes.json` into per-area files under `history/research/probes/<area>.json` and update `packages/history/src/probes.ts`, `packages/history/src/plan.ts`, `packages/metrics/src/at-risk.ts`, `packages/metrics/src/variants.ts`, and `packages/metrics/loop.ts` to read `probes/*.json` with backward-compatible fallback to `probes.json`. Add `array/group-by` (`["array/group-by", list, fn]`) to `@lionlang/core` in `specs/mod-array.lion.json`, integrate it with the interop grid (`packages/metrics/src/grid-cases.ts`), document it with a runnable example in `docs-model/pages/reference/standard-library.json`, and use it in `history/outputs.json`. Create a shared `vitest.shared.ts` enabling `fsModuleCache: true` and load-aware `maxWorkers` across all 8 workspace `vitest.config.ts` files. Update `.husky/pre-commit` to support seeding `<git-common-dir>/lion-reach-map.json` via `bun run affected --map` (`LION_SEED_REACH_MAP=1`) while guiding contributors when no reach map is seeded yet, raise the V8-traced test timeout in `packages/metrics/src/reach.ts` (`testTimeout: 600_000`) and fail map creation when any non-vitest test command fails, and update `.github/workflows/ci.yml` to run `bunx turbo test --concurrency=1`.

**Consequences.** Biome no longer scans or warns on JSON files, and splitting probes by area under `history/research/probes/` eliminates cross-branch merge conflicts on a single monolithic probe array. `array/group-by` provides an $O(N)$ order-preserving grouping primitive across plain code and the logic layer, simplifying `history/outputs.json` while keeping generated pages byte-for-byte identical. Vitest persists module transforms across runs and caps workers cleanly under host load, CI truly runs package tests sequentially, and the first commit on any clone automatically seeds the shared cross-worktree reach map.

**Alternatives considered.**

- Raise Biome's `files.maxSize` above 1.0 MiB instead of excluding JSON files. JSON data files (notes, probes, research models, configs) do not belong in Biome's lint/format scope at all; excluding JSON files from `biome.jsonc` removes both the warning and unnecessary formatting churn.
- Run `bun run affected --map` inside `bun run prepare`. `bun install` invokes `prepare`, so running the entire test suite inside `prepare` would slow down every dependency install; seeding lazily on the first pre-commit when no reach map exists costs zero extra work compared to the full-suite fallback.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `biome-excludes-json-files`: `exclude-json-files-from-biome`. "Remove JSON files from `biome.jsonc` so Biome checks only TypeScript, JavaScript, CSS, HTML, Markdown, and `biome.jsonc` (not JSON data/config files)."
- Holds when Lion is run: `probes-split-by-area-directory` is `split`. "Split `history/research/probes.json` into per-area files under `history/research/probes/<area>.json` and update `packages/history/src/probes.ts`, `packages/history/src/plan.ts`, `packages/metrics/src/at-risk.ts`, `packages/metrics/src/variants.ts`, and `packages/metrics/loop.ts` to read `probes/*.json` with backward-compatible fallback to `probes.json`."
- Holds when Lion is run: `array-group-by-stdlib` is `grouped`. "Add `array/group-by` (`["array/group-by", list, fn]`) to `@lionlang/core` in `specs/mod-array.lion.json`, integrate it with the interop grid (`packages/metrics/src/grid-cases.ts`), document it with a runnable example in `docs-model/pages/reference/standard-library.json`, and use it in `history/outputs.json`."
- Holds when Lion is run: `array/group-by` exists. "Add `array/group-by` (`["array/group-by", list, fn]`) to `@lionlang/core` in `specs/mod-array.lion.json`, integrate it with the interop grid (`packages/metrics/src/grid-cases.ts`), document it with a runnable example in `docs-model/pages/reference/standard-library.json`, and use it in `history/outputs.json`."
- Holds when Lion is run: `vitest-fs-cache-and-load-aware-workers` is `configured`. "Create a shared `vitest.shared.ts` enabling `fsModuleCache: true` and load-aware `maxWorkers` across all 8 workspace `vitest.config.ts` files. Update `.husky/pre-commit` to support seeding `<git-common-dir>/lion-reach-map.json` via `bun run affected --map` (`LION_SEED_REACH_MAP=1`) while guiding contributors when no reach map is seeded yet, raise the V8-traced test timeout in `packages/metrics/src/reach.ts` (`testTimeout: 600_000`) and fail map creation when any non-vitest test command fails, and update `.github/workflows/ci.yml` to run `bunx turbo test --concurrency=1`."
- Holds when Lion is run: `pre-commit-auto-seeds-shared-reach-map` is `auto-seeded`. "Create a shared `vitest.shared.ts` enabling `fsModuleCache: true` and load-aware `maxWorkers` across all 8 workspace `vitest.config.ts` files. Update `.husky/pre-commit` to support seeding `<git-common-dir>/lion-reach-map.json` via `bun run affected --map` (`LION_SEED_REACH_MAP=1`) while guiding contributors when no reach map is seeded yet, raise the V8-traced test timeout in `packages/metrics/src/reach.ts` (`testTimeout: 600_000`) and fail map creation when any non-vitest test command fails, and update `.github/workflows/ci.yml` to run `bunx turbo test --concurrency=1`."
- Stated, not checked by running Lion: decided `per-area-research-probes-directory`: `split-probes-into-per-area-files-with-fallback`. "Split `history/research/probes.json` into per-area files under `history/research/probes/<area>.json` and update `packages/history/src/probes.ts`, `packages/history/src/plan.ts`, `packages/metrics/src/at-risk.ts`, `packages/metrics/src/variants.ts`, and `packages/metrics/loop.ts` to read `probes/*.json` with backward-compatible fallback to `probes.json`."
- Stated, not checked by running Lion: decided `array-group-by-stdlib-primitive`: `add-linear-array-group-by-to-core-stdlib`. "Add `array/group-by` (`["array/group-by", list, fn]`) to `@lionlang/core` in `specs/mod-array.lion.json`, integrate it with the interop grid (`packages/metrics/src/grid-cases.ts`), document it with a runnable example in `docs-model/pages/reference/standard-library.json`, and use it in `history/outputs.json`."
- Stated, not checked by running Lion: decided `vitest-fs-cache-load-aware-workers-and-lazy-reach-seed`: `shared-vitest-cache-and-lazy-pre-commit-reach-seeding`. "Create a shared `vitest.shared.ts` enabling `fsModuleCache: true` and load-aware `maxWorkers` across all 8 workspace `vitest.config.ts` files. Update `.husky/pre-commit` to support seeding `<git-common-dir>/lion-reach-map.json` via `bun run affected --map` (`LION_SEED_REACH_MAP=1`) while guiding contributors when no reach map is seeded yet, raise the V8-traced test timeout in `packages/metrics/src/reach.ts` (`testTimeout: 600_000`) and fail map creation when any non-vitest test command fails, and update `.github/workflows/ci.yml` to run `bunx turbo test --concurrency=1`."
- Holds when Lion is run: rule `biome-does-not-check-json-files` holds. "Remove JSON files from `biome.jsonc` so Biome checks only TypeScript, JavaScript, CSS, HTML, Markdown, and `biome.jsonc` (not JSON data/config files)."
- Holds when Lion is run: rule `research-probes-stored-per-area` holds. "Split `history/research/probes.json` into per-area files under `history/research/probes/<area>.json` and update `packages/history/src/probes.ts`, `packages/history/src/plan.ts`, `packages/metrics/src/at-risk.ts`, `packages/metrics/src/variants.ts`, and `packages/metrics/loop.ts` to read `probes/*.json` with backward-compatible fallback to `probes.json`."
- Holds when Lion is run: rule `array-group-by-works-everywhere` holds. "Add `array/group-by` (`["array/group-by", list, fn]`) to `@lionlang/core` in `specs/mod-array.lion.json`, integrate it with the interop grid (`packages/metrics/src/grid-cases.ts`), document it with a runnable example in `docs-model/pages/reference/standard-library.json`, and use it in `history/outputs.json`."
- Holds when Lion is run: rule `vitest-cached-and-reach-map-auto-seeded` holds. "Create a shared `vitest.shared.ts` enabling `fsModuleCache: true` and load-aware `maxWorkers` across all 8 workspace `vitest.config.ts` files. Update `.husky/pre-commit` to support seeding `<git-common-dir>/lion-reach-map.json` via `bun run affected --map` (`LION_SEED_REACH_MAP=1`) while guiding contributors when no reach map is seeded yet, raise the V8-traced test timeout in `packages/metrics/src/reach.ts` (`testTimeout: 600_000`) and fail map creation when any non-vitest test command fails, and update `.github/workflows/ci.yml` to run `bunx turbo test --concurrency=1`."
- Holds when Lion is run: `biome-excludes-json-data-files` is `excluded`. "Remove JSON files from `biome.jsonc` so Biome checks only TypeScript, JavaScript, CSS, HTML, Markdown, and `biome.jsonc` (not JSON data/config files)."

<a id="biome-excludes-json-files"></a>

## biome-excludes-json-files

Now: `exclude-json-files-from-biome`.

- 2026-12-01 `biome-excludes-json-files`: `exclude-json-files-from-biome` over `raise-biome-max-file-size`: "Remove JSON files from `biome.jsonc` so Biome checks only TypeScript, JavaScript, CSS, HTML, Markdown, and `biome.jsonc` (not JSON data/config files)." (`probes-split-group-by-vitest-cache-and-reach-seed.json`)

<a id="per-area-research-probes-directory"></a>

## per-area-research-probes-directory

Now: `split-probes-into-per-area-files-with-fallback`.

- 2026-12-01 `per-area-research-probes-directory`: `split-probes-into-per-area-files-with-fallback` over `monolithic-probes-json-file`: "Split `history/research/probes.json` into per-area files under `history/research/probes/<area>.json` and update `packages/history/src/probes.ts`, `packages/history/src/plan.ts`, `packages/metrics/src/at-risk.ts`, `packages/metrics/src/variants.ts`, and `packages/metrics/loop.ts` to read `probes/*.json` with backward-compatible fallback to `probes.json`." (`probes-split-group-by-vitest-cache-and-reach-seed.json`)

<a id="vitest-fs-cache-load-aware-workers-and-lazy-reach-seed"></a>

## vitest-fs-cache-load-aware-workers-and-lazy-reach-seed

Now: `shared-vitest-cache-and-lazy-pre-commit-reach-seeding`.

- 2026-12-01 `vitest-fs-cache-load-aware-workers-and-lazy-reach-seed`: `shared-vitest-cache-and-lazy-pre-commit-reach-seeding` over `seed-reach-map-inside-bun-prepare`: "Create a shared `vitest.shared.ts` enabling `fsModuleCache: true` and load-aware `maxWorkers` across all 8 workspace `vitest.config.ts` files. Update `.husky/pre-commit` to support seeding `<git-common-dir>/lion-reach-map.json` via `bun run affected --map` (`LION_SEED_REACH_MAP=1`) while guiding contributors when no reach map is seeded yet, raise the V8-traced test timeout in `packages/metrics/src/reach.ts` (`testTimeout: 600_000`) and fail map creation when any non-vitest test command fails, and update `.github/workflows/ci.yml` to run `bunx turbo test --concurrency=1`." (`probes-split-group-by-vitest-cache-and-reach-seed.json`)

<a id="unified-site-navigation-and-generated-landing"></a>

## unified-site-navigation-and-generated-landing

Now: `shared-site-catalog-generated-index-and-single-studio-runtime`.

- 2026-12-02 `unified-site-navigation-and-generated-landing`: `shared-site-catalog-generated-index-and-single-studio-runtime` over `hand-edited-index-html-with-divergent-navbars`, `separate-landing-page-ui-stage-runtime`: "Create a single shared site catalog and chrome module (packages/site-runtime/src/site-catalog.ts) plus a pure landing-page generator (packages/site-runtime/src/render-index.ts) wired into bun run docs so docs/index.html, docs/docs.html, docs/playground.html, docs/artifacts/*.html, and docs/changelog.html (via history/outputs.json) share unified top-level navigation (Studio, Proof Apps, For agents, Packages, Docs, llms.txt, Changelog, GitHub) with zero dead anchors." (`unified-website-and-studio-bridge.json`)

<a id="unified-website-and-studio-bridge"></a>

### Unify lionlang.dev navigation, generate docs/index.html from the site catalog, and consolidate all 19 live apps into Lion Studio

Recorded 2026-12-02 in `history/notes/unified-website-and-studio-bridge.json`.

**Context.** Although docs/docs.html, docs/playground.html, docs/artifacts/*.html, and docs/changelog.html were generated from source models, docs/index.html remained hand-maintained. Four pages showed four different navigation bars (docs/docs.html and docs/changelog.html omitted Studio, docs/changelog.html carried dead anchors #features, #logic, and #editor, and standalone docs/artifacts/*.html omitted home/docs links), docs/index.html drifted to stale counts (14 apps, 6 flagship proof apps, 36 UI primitives) while omitting Verified UI/UX Studio, docs/playground.html kept a stale 'Explore 8 interactive' meta description, and docs/index.html embedded a second duplicate runtime (ui-stage.js + lion-ui.js) for 4 inline examples that overlapped with Lion Studio.

**Decision.** Create a single shared site catalog and chrome module (packages/site-runtime/src/site-catalog.ts) plus a pure landing-page generator (packages/site-runtime/src/render-index.ts) wired into bun run docs so docs/index.html, docs/docs.html, docs/playground.html, docs/artifacts/*.html, and docs/changelog.html (via history/outputs.json) share unified top-level navigation (Studio, Proof Apps, For agents, Packages, Docs, llms.txt, Changelog, GitHub) with zero dead anchors. Move the 4 inline landing-page examples (research-stream, booking-rules, deploy-policy, service-graph) into first-class verified JSON programs in packages/examples/ under a Building Blocks group in Lion Studio (19 live apps total), remove the redundant docs/ui-stage.js and docs/lion-ui.js runtime, compute all landing-page and Studio counts dynamically from the catalog, package.json versions, and @lionlang/ui's live primitive count (41 primitives), and keep docs/index.html focused with a 3-button single-row hero and dual Open-in-Studio and Standalone links on all 7 flagship Proof App cards.

**Consequences.** Every public page on lionlang.dev shares one consistent navigation graph with zero dead anchors, standalone artifacts link cleanly back to Home, All Artifacts, Docs, and Live Studio, docs/index.html is generated and freshness-checked by bun run docs --check with zero Web Worker boot overhead, and all 19 interactive apps (7 Lion-Only Proofs, 4 Building Blocks, 6 Graph-as-Code blueprints, 2 Protocol & Ontology studios) run on one unified formally verified Studio runtime.

**Alternatives considered.**

- Continue hand-editing docs/index.html and patching counts manually. Already drifted across app and primitive counts and left docs.html, changelog.html, and index.html with divergent navigation bars.
- Keep the 4 inline examples on docs/index.html beside #proof-apps using a separate ui-stage.js runtime. Duplicated the interactive Studio runtime on the landing page, added extra hero buttons, and split live apps across two incompatible shells.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `unified-site-navigation-and-generated-landing`: `shared-site-catalog-generated-index-and-single-studio-runtime`. "Create a single shared site catalog and chrome module (packages/site-runtime/src/site-catalog.ts) plus a pure landing-page generator (packages/site-runtime/src/render-index.ts) wired into bun run docs so docs/index.html, docs/docs.html, docs/playground.html, docs/artifacts/*.html, and docs/changelog.html (via history/outputs.json) share unified top-level navigation (Studio, Proof Apps, For agents, Packages, Docs, llms.txt, Changelog, GitHub) with zero dead anchors."
- Holds when Lion is run: `unified-site-navigation` exists. "Every public page on lionlang.dev shares one consistent navigation graph with zero dead anchors, standalone artifacts link cleanly back to Home, All Artifacts, Docs, and Live Studio, docs/index.html is generated and freshness-checked by bun run docs --check with zero Web Worker boot overhead, and all 19 interactive apps (7 Lion-Only Proofs, 4 Building Blocks, 6 Graph-as-Code blueprints, 2 Protocol & Ontology studios) run on one unified formally verified Studio runtime."
- Holds when Lion is run: rule `site-navigation-matches-live-anchors` holds. "Create a single shared site catalog and chrome module (packages/site-runtime/src/site-catalog.ts) plus a pure landing-page generator (packages/site-runtime/src/render-index.ts) wired into bun run docs so docs/index.html, docs/docs.html, docs/playground.html, docs/artifacts/*.html, and docs/changelog.html (via history/outputs.json) share unified top-level navigation (Studio, Proof Apps, For agents, Packages, Docs, llms.txt, Changelog, GitHub) with zero dead anchors."
- Holds when Lion is run: `generated-index-html` exists. "Move the 4 inline landing-page examples (research-stream, booking-rules, deploy-policy, service-graph) into first-class verified JSON programs in packages/examples/ under a Building Blocks group in Lion Studio (19 live apps total), remove the redundant docs/ui-stage.js and docs/lion-ui.js runtime, compute all landing-page and Studio counts dynamically from the catalog, package.json versions, and @lionlang/ui's live primitive count (41 primitives), and keep docs/index.html focused with a 3-button single-row hero and dual Open-in-Studio and Standalone links on all 7 flagship Proof App cards."
- Holds when Lion is run: rule `landing-page-generated-from-catalog` holds. "Move the 4 inline landing-page examples (research-stream, booking-rules, deploy-policy, service-graph) into first-class verified JSON programs in packages/examples/ under a Building Blocks group in Lion Studio (19 live apps total), remove the redundant docs/ui-stage.js and docs/lion-ui.js runtime, compute all landing-page and Studio counts dynamically from the catalog, package.json versions, and @lionlang/ui's live primitive count (41 primitives), and keep docs/index.html focused with a 3-button single-row hero and dual Open-in-Studio and Standalone links on all 7 flagship Proof App cards."
- Holds when Lion is run: `unified-studio-building-blocks` exists. "Move the 4 inline landing-page examples (research-stream, booking-rules, deploy-policy, service-graph) into first-class verified JSON programs in packages/examples/ under a Building Blocks group in Lion Studio (19 live apps total), remove the redundant docs/ui-stage.js and docs/lion-ui.js runtime, compute all landing-page and Studio counts dynamically from the catalog, package.json versions, and @lionlang/ui's live primitive count (41 primitives), and keep docs/index.html focused with a 3-button single-row hero and dual Open-in-Studio and Standalone links on all 7 flagship Proof App cards."

<a id="docs-cpu-time-budget"></a>

## docs-cpu-time-budget

Now: `cpu-usage-budget-with-hard-wall-cap`.

- 2026-12-02 `docs-cpu-time-budget`: `cpu-usage-budget-with-hard-wall-cap` over `loadavg-heuristic-or-raised-wall-threshold`: "Measure `process.cpuUsage()` on every doc example run in `packages/site-runtime/build-docs.ts` via a pure `effectiveExampleMs` helper gated on CPU time (with a `HARD_WALL_EXAMPLE_MS` hang cap) instead of `loadavg()` heuristics." (`dev-ergonomics-friction-fixes.json`)

<a id="dev-ergonomics-friction-fixes"></a>

### CPU-gated docs speed checks, merge-safe regen and history, bare-global extraction guard, and shared reach map sync

Recorded 2026-12-02 in `history/notes/dev-ergonomics-friction-fixes.json`.

**Context.** During multi-worktree development and merging of the Datomic & DataScript implementation, five concrete developer-ergonomics friction points surfaced: (1) `packages/site-runtime/build-docs.ts` did not measure `process.cpuUsage()` on the initial example run and relied on a capped `loadavg()` heuristic during retries, causing valid commits to fail `docs --check` under high unrelated host CPU contention; (2) `bun run regen` failed to boot `extract` when git merges left conflict markers in generated targets (`packages/core/src/**`, `docs/*`, `CHANGELOG.md`, `DECISIONS.md`) even after all handwritten conflicts were resolved; (3) `packages/history/src/git.ts` only walked `HEAD`, causing `history write` and `history check` to fail during an in-progress merge when notes from `MERGE_HEAD` referenced commits not yet reachable from `HEAD`; (4) `validateSpecExpressions` in `packages/metrics/src/extract-ts.ts` did not flag bare JS global constructor heads such as `["Symbol", "db"]`, letting them pass initial extraction and fail only later in the Stage-1 === Stage-2 bootstrap test; and (5) `packages/metrics/src/reach.ts` preferred a potentially older local `out/reach/map.json` over `<git-common-dir>/lion-reach-map.json`, did not sync local maps into the shared common dir, and `bun run affected` lacked a `--status` check.

**Decision.** Measure `process.cpuUsage()` on every doc example run in `packages/site-runtime/build-docs.ts` via a pure `effectiveExampleMs` helper gated on CPU time (with a `HARD_WALL_EXAMPLE_MS` hang cap) instead of `loadavg()` heuristics. Back `bun run regen` with `packages/metrics/regen.ts` (and pure helper `packages/metrics/src/regen.ts`) supporting `--resolve-generated` to cleanly reset conflicted generated files while refusing when handwritten files remain conflicted. Update `packages/history/src/git.ts` to detect `MERGE_HEAD` via `git rev-parse --verify -q MERGE_HEAD`, union `HEAD` and `MERGE_HEAD` in commit and file-addition logs, and include both parents on `workingTree`. Extend `validateSpecExpressions` in `packages/metrics/src/extract-ts.ts` to reject unshadowed bare JS global constructor heads (`Symbol`, `Date`, `Math`, `JSON`, `Map`, `Set`, `RegExp`, `Error`, `Promise`, `BigInt`, etc.) with actionable `["ts/call", ["global", ...]]` / `["new", ...]` hints. Update `packages/metrics/src/reach.ts` to select the newest reach map between `out/reach/map.json` and `<git-common-dir>/lion-reach-map.json` (syncing local-only maps to the shared path), add `--status` to `packages/metrics/affected.ts`, and seed the shared reach map.

**Consequences.** Docs speed checks stay deterministic under heavy multi-worktree host load while still catching slow or hung examples. Merging branches with generated-file conflicts becomes a single `bun run regen --resolve-generated` command, and `history write`/`check` succeed cleanly during in-progress merges in either direction. Bare JS global constructor mistakes in `specs/*.lion.json` fail fast in `extract --changed` instead of waiting for bootstrap tests, and worktrees automatically share the newest reach map.

**Alternatives considered.**

- Raise `SLOW_EXAMPLE_MS` in `build-docs.ts` to tolerate host load spikes. Raising the threshold masks genuinely slow examples on an idle machine; gating on `process.cpuUsage()` with a hard wall-clock hang guard keeps the strict 1500 ms browser budget while ignoring external CPU contention.
- Require manual `git checkout --ours` on every generated file during merges. Listing dozens of generated `.ts`, `docs/`, and history outputs by hand is error-prone and slows every rebase or merge; deriving generated targets directly from `specs/*.lion.json` and docs/history outputs guarantees only generated files are reset.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `docs-cpu-time-budget`: `cpu-usage-budget-with-hard-wall-cap`. "Measure `process.cpuUsage()` on every doc example run in `packages/site-runtime/build-docs.ts` via a pure `effectiveExampleMs` helper gated on CPU time (with a `HARD_WALL_EXAMPLE_MS` hang cap) instead of `loadavg()` heuristics."
- Holds when Lion is run: rule `reach-map-picks-newest-and-syncs-shared` holds. "Update `packages/metrics/src/reach.ts` to select the newest reach map between `out/reach/map.json` and `<git-common-dir>/lion-reach-map.json` (syncing local-only maps to the shared path), add `--status` to `packages/metrics/affected.ts`, and seed the shared reach map."
- Holds when Lion is run: `docs-cpu-time-budget` is `cpu-gated`. "Measure `process.cpuUsage()` on every doc example run in `packages/site-runtime/build-docs.ts` via a pure `effectiveExampleMs` helper gated on CPU time (with a `HARD_WALL_EXAMPLE_MS` hang cap) instead of `loadavg()` heuristics."
- Holds when Lion is run: `regen-resolve-generated` is `supported`. "Back `bun run regen` with `packages/metrics/regen.ts` (and pure helper `packages/metrics/src/regen.ts`) supporting `--resolve-generated` to cleanly reset conflicted generated files while refusing when handwritten files remain conflicted."
- Holds when Lion is run: `history-git-merge-head` is `merge-aware`. "Update `packages/history/src/git.ts` to detect `MERGE_HEAD` via `git rev-parse --verify -q MERGE_HEAD`, union `HEAD` and `MERGE_HEAD` in commit and file-addition logs, and include both parents on `workingTree`."
- Holds when Lion is run: `extract-bare-global-guard` is `checked`. "Extend `validateSpecExpressions` in `packages/metrics/src/extract-ts.ts` to reject unshadowed bare JS global constructor heads (`Symbol`, `Date`, `Math`, `JSON`, `Map`, `Set`, `RegExp`, `Error`, `Promise`, `BigInt`, etc.) with actionable `["ts/call", ["global", ...]]` / `["new", ...]` hints."
- Holds when Lion is run: `reach-map-sync-and-status` is `synced`. "Update `packages/metrics/src/reach.ts` to select the newest reach map between `out/reach/map.json` and `<git-common-dir>/lion-reach-map.json` (syncing local-only maps to the shared path), add `--status` to `packages/metrics/affected.ts`, and seed the shared reach map."
- Stated, not checked by running Lion: decided `regen-resolve-generated-conflicts`: `spec-derived-regen-cli-with-resolve-generated-flag`. "Back `bun run regen` with `packages/metrics/regen.ts` (and pure helper `packages/metrics/src/regen.ts`) supporting `--resolve-generated` to cleanly reset conflicted generated files while refusing when handwritten files remain conflicted."
- Stated, not checked by running Lion: decided `history-merge-head-support`: `union-head-and-merge-head-during-in-progress-merge`. "Update `packages/history/src/git.ts` to detect `MERGE_HEAD` via `git rev-parse --verify -q MERGE_HEAD`, union `HEAD` and `MERGE_HEAD` in commit and file-addition logs, and include both parents on `workingTree`."
- Stated, not checked by running Lion: decided `extract-bare-global-constructor-guard`: `reject-unshadowed-bare-js-global-heads-before-emit`. "Extend `validateSpecExpressions` in `packages/metrics/src/extract-ts.ts` to reject unshadowed bare JS global constructor heads (`Symbol`, `Date`, `Math`, `JSON`, `Map`, `Set`, `RegExp`, `Error`, `Promise`, `BigInt`, etc.) with actionable `["ts/call", ["global", ...]]` / `["new", ...]` hints."
- Stated, not checked by running Lion: decided `reach-map-newest-sync-and-status`: `select-newest-map-sync-to-common-dir-and-expose-status`. "Update `packages/metrics/src/reach.ts` to select the newest reach map between `out/reach/map.json` and `<git-common-dir>/lion-reach-map.json` (syncing local-only maps to the shared path), add `--status` to `packages/metrics/affected.ts`, and seed the shared reach map."
- Holds when Lion is run: rule `docs-speed-check-uses-cpu-time` holds. "Measure `process.cpuUsage()` on every doc example run in `packages/site-runtime/build-docs.ts` via a pure `effectiveExampleMs` helper gated on CPU time (with a `HARD_WALL_EXAMPLE_MS` hang cap) instead of `loadavg()` heuristics."
- Holds when Lion is run: rule `regen-resolves-generated-merge-conflicts` holds. "Back `bun run regen` with `packages/metrics/regen.ts` (and pure helper `packages/metrics/src/regen.ts`) supporting `--resolve-generated` to cleanly reset conflicted generated files while refusing when handwritten files remain conflicted."
- Holds when Lion is run: rule `history-reads-merge-head-during-merge` holds. "Update `packages/history/src/git.ts` to detect `MERGE_HEAD` via `git rev-parse --verify -q MERGE_HEAD`, union `HEAD` and `MERGE_HEAD` in commit and file-addition logs, and include both parents on `workingTree`."
- Holds when Lion is run: rule `extract-rejects-bare-js-global-heads` holds. "Extend `validateSpecExpressions` in `packages/metrics/src/extract-ts.ts` to reject unshadowed bare JS global constructor heads (`Symbol`, `Date`, `Math`, `JSON`, `Map`, `Set`, `RegExp`, `Error`, `Promise`, `BigInt`, etc.) with actionable `["ts/call", ["global", ...]]` / `["new", ...]` hints."

<a id="extract-bare-global-constructor-guard"></a>

## extract-bare-global-constructor-guard

Now: `reject-unshadowed-bare-js-global-heads-before-emit`.

- 2026-12-02 `extract-bare-global-constructor-guard`: `reject-unshadowed-bare-js-global-heads-before-emit` over `wait-for-stage2-bootstrap-failure`: "Extend `validateSpecExpressions` in `packages/metrics/src/extract-ts.ts` to reject unshadowed bare JS global constructor heads (`Symbol`, `Date`, `Math`, `JSON`, `Map`, `Set`, `RegExp`, `Error`, `Promise`, `BigInt`, etc.) with actionable `["ts/call", ["global", ...]]` / `["new", ...]` hints." (`dev-ergonomics-friction-fixes.json`)

<a id="history-merge-head-support"></a>

## history-merge-head-support

Now: `union-head-and-merge-head-during-in-progress-merge`.

- 2026-12-02 `history-merge-head-support`: `union-head-and-merge-head-during-in-progress-merge` over `walk-only-head`: "Update `packages/history/src/git.ts` to detect `MERGE_HEAD` via `git rev-parse --verify -q MERGE_HEAD`, union `HEAD` and `MERGE_HEAD` in commit and file-addition logs, and include both parents on `workingTree`." (`dev-ergonomics-friction-fixes.json`)

<a id="reach-map-newest-sync-and-status"></a>

## reach-map-newest-sync-and-status

Now: `select-newest-map-sync-to-common-dir-and-expose-status`.

- 2026-12-02 `reach-map-newest-sync-and-status`: `select-newest-map-sync-to-common-dir-and-expose-status` over `always-prefer-local-map-without-sync`: "Update `packages/metrics/src/reach.ts` to select the newest reach map between `out/reach/map.json` and `<git-common-dir>/lion-reach-map.json` (syncing local-only maps to the shared path), add `--status` to `packages/metrics/affected.ts`, and seed the shared reach map." (`dev-ergonomics-friction-fixes.json`)

<a id="regen-resolve-generated-conflicts"></a>

## regen-resolve-generated-conflicts

Now: `spec-derived-regen-cli-with-resolve-generated-flag`.

- 2026-12-02 `regen-resolve-generated-conflicts`: `spec-derived-regen-cli-with-resolve-generated-flag` over `manual-checkout-of-generated-files-during-merges`: "Back `bun run regen` with `packages/metrics/regen.ts` (and pure helper `packages/metrics/src/regen.ts`) supporting `--resolve-generated` to cleanly reset conflicted generated files while refusing when handwritten files remain conflicted." (`dev-ergonomics-friction-fixes.json`)

<a id="ui-grid-cell-overflow-proof-and-containment"></a>

## ui-grid-cell-overflow-proof-and-containment

Now: `responsive-grid-css-plus-static-cell-fit-proof-and-container-overflow-oracle`.

- 2026-12-02 `ui-grid-cell-overflow-proof-and-containment`: `responsive-grid-css-plus-static-cell-fit-proof-and-container-overflow-oracle` over `patching-single-metric-label-only`, `silently-truncating-metrics-with-ellipsis`: "Close the overflow class across all three layers of @lionlang/ui. First, upgrade packages/ui/src/styles.css so .lion-ui-grid reflows automatically via repeat(auto-fit, minmax(min(100%, max(175px, calc((100% - (var(--ui-cols, 2) - 1) * var(--ui-gap, 0.9rem)) / var(--ui-cols, 2)))), 1fr)), .lion-ui-metric sets min-width: 0 and container-type: inline-size, and .lion-ui-metric-value uses fluid container-query font sizing clamp(0.95rem, 11cqi, 1.35rem) with overflow-wrap: anywhere. Second, add automatic static grid-cell text-fit verification (layout/grid-cell-text-overflow Datalog rule plus kernel-checked verifyGridCellFitSmt SMT proof) to packages/ui/src/verify.ts handling both cols and columns props on ui/grid. Third, extend packages/ui/src/oracle.ts (BROWSER_SNAPSHOT_SCRIPT and verifyBrowserSnapshots) with container-overflow telemetry and the browser/element-overflows-container Datalog rule." (`ui-cell-overflow-proof-and-containment.json`)

<a id="ui-cell-overflow-proof-and-containment"></a>

### Close UI grid-cell text overflow with responsive CSS containment, static Datalog/SMT cell-fit proofs, and browser container-overflow oracle verification

Recorded 2026-12-02 in `history/notes/ui-cell-overflow-proof-and-containment.json`.

**Context.** In narrow containers such as Lion Studio's split preview pane, rigid multi-column ui/grid tracks (repeat(N, minmax(0, 1fr))) crushed ui/metric cards below 140px while fixed 1.35rem monospace values like EXPLOITABLE overflowed the card border. Neither build-time verification nor the browser oracle caught this because verifyUiProgram did not automatically check ui/grid cell text widths against track widths, packages/ui/src/styles.css omitted min-width: 0 and overflow-wrap on .lion-ui-metric/.lion-ui-metric-value, and packages/ui/src/oracle.ts checked only viewport overflow rather than element-clips-container overflow.

**Decision.** Close the overflow class across all three layers of @lionlang/ui. First, upgrade packages/ui/src/styles.css so .lion-ui-grid reflows automatically via repeat(auto-fit, minmax(min(100%, max(175px, calc((100% - (var(--ui-cols, 2) - 1) * var(--ui-gap, 0.9rem)) / var(--ui-cols, 2)))), 1fr)), .lion-ui-metric sets min-width: 0 and container-type: inline-size, and .lion-ui-metric-value uses fluid container-query font sizing clamp(0.95rem, 11cqi, 1.35rem) with overflow-wrap: anywhere. Second, add automatic static grid-cell text-fit verification (layout/grid-cell-text-overflow Datalog rule plus kernel-checked verifyGridCellFitSmt SMT proof) to packages/ui/src/verify.ts handling both cols and columns props on ui/grid. Third, extend packages/ui/src/oracle.ts (BROWSER_SNAPSHOT_SCRIPT and verifyBrowserSnapshots) with container-overflow telemetry and the browser/element-overflows-container Datalog rule.

**Consequences.** Metric cards in multi-column grids never overflow their borders at any desktop, Studio split-pane, or mobile width; static verification flags unbreakable text exceeding a grid track's width budget with why provenance and kernel-checked SMT proofs; and the browser oracle deterministically catches any element whose content overflows its non-scrollable container or parent border.

**Alternatives considered.**

- Shorten EXPLOITABLE in cloud-iam-spof-auditor.json only. Patches a single string while leaving rigid grid tracks, unwrapped metric values, and both verification gaps intact for every future app.
- Truncate metric values with text-overflow: ellipsis. Silently hides critical security and financial status text (such as EXPLOITABLE or UNSAT VERIFIED) instead of reflowing tracks and scaling typography legibly.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `ui-grid-cell-overflow-proof-and-containment`: `responsive-grid-css-plus-static-cell-fit-proof-and-container-overflow-oracle`. "Close the overflow class across all three layers of @lionlang/ui. First, upgrade packages/ui/src/styles.css so .lion-ui-grid reflows automatically via repeat(auto-fit, minmax(min(100%, max(175px, calc((100% - (var(--ui-cols, 2) - 1) * var(--ui-gap, 0.9rem)) / var(--ui-cols, 2)))), 1fr)), .lion-ui-metric sets min-width: 0 and container-type: inline-size, and .lion-ui-metric-value uses fluid container-query font sizing clamp(0.95rem, 11cqi, 1.35rem) with overflow-wrap: anywhere. Second, add automatic static grid-cell text-fit verification (layout/grid-cell-text-overflow Datalog rule plus kernel-checked verifyGridCellFitSmt SMT proof) to packages/ui/src/verify.ts handling both cols and columns props on ui/grid. Third, extend packages/ui/src/oracle.ts (BROWSER_SNAPSHOT_SCRIPT and verifyBrowserSnapshots) with container-overflow telemetry and the browser/element-overflows-container Datalog rule."
- Holds when Lion is run: `ui-responsive-grid-and-fluid-metric-css` exists. "First, upgrade packages/ui/src/styles.css so .lion-ui-grid reflows automatically via repeat(auto-fit, minmax(min(100%, max(175px, calc((100% - (var(--ui-cols, 2) - 1) * var(--ui-gap, 0.9rem)) / var(--ui-cols, 2)))), 1fr)), .lion-ui-metric sets min-width: 0 and container-type: inline-size, and .lion-ui-metric-value uses fluid container-query font sizing clamp(0.95rem, 11cqi, 1.35rem) with overflow-wrap: anywhere."
- Holds when Lion is run: rule `ui-css-prevents-metric-card-overflow` holds. "First, upgrade packages/ui/src/styles.css so .lion-ui-grid reflows automatically via repeat(auto-fit, minmax(min(100%, max(175px, calc((100% - (var(--ui-cols, 2) - 1) * var(--ui-gap, 0.9rem)) / var(--ui-cols, 2)))), 1fr)), .lion-ui-metric sets min-width: 0 and container-type: inline-size, and .lion-ui-metric-value uses fluid container-query font sizing clamp(0.95rem, 11cqi, 1.35rem) with overflow-wrap: anywhere."
- Holds when Lion is run: `ui-grid-cell-text-fit-proof` exists. "Second, add automatic static grid-cell text-fit verification (layout/grid-cell-text-overflow Datalog rule plus kernel-checked verifyGridCellFitSmt SMT proof) to packages/ui/src/verify.ts handling both cols and columns props on ui/grid."
- Holds when Lion is run: rule `ui-verify-checks-grid-cell-text-fit` holds. "Second, add automatic static grid-cell text-fit verification (layout/grid-cell-text-overflow Datalog rule plus kernel-checked verifyGridCellFitSmt SMT proof) to packages/ui/src/verify.ts handling both cols and columns props on ui/grid."
- Holds when Lion is run: `ui-oracle-container-overflow-rule` exists. "Third, extend packages/ui/src/oracle.ts (BROWSER_SNAPSHOT_SCRIPT and verifyBrowserSnapshots) with container-overflow telemetry and the browser/element-overflows-container Datalog rule."
- Holds when Lion is run: rule `ui-oracle-checks-container-overflow` holds. "Third, extend packages/ui/src/oracle.ts (BROWSER_SNAPSHOT_SCRIPT and verifyBrowserSnapshots) with container-overflow telemetry and the browser/element-overflows-container Datalog rule."

<a id="extract-transpiler-strict-mode-validation"></a>

## extract-transpiler-strict-mode-validation

Now: `bun-transpiler-transform-sync-before-write`.

- 2026-12-02 `extract-transpiler-strict-mode-validation`: `bun-transpiler-transform-sync-before-write` over `full-tsc-per-spec`: "Run `Bun.Transpiler` (`transformSync`) inside `validateEmittedTypeScript` in `packages/metrics/src/extract-ts.ts` so strict-mode errors like `yield*` or `await` inside non-generator/non-async closures fail extraction atomically before any file is written, with property-based tests in `packages/metrics/src/tests/extraction-guards.test.ts`." (`transpiler-extract-guard-mutation-ratchet-and-incremental-reach.json`)

<a id="transpiler-extract-guard-mutation-ratchet-and-incremental-reach"></a>

### Bun.Transpiler strict-mode extraction guard, stale-mutation policy ratchet, and incremental reach-map refresh

Recorded 2026-12-02 in `history/notes/transpiler-extract-guard-mutation-ratchet-and-incremental-reach.json`.

**Context.** Three tooling and reliability gaps surfaced during spec extraction, mutation testing, and reach mapping: (1) `validateEmittedTypeScript` in `packages/metrics/src/extract-ts.ts` checked only TypeScript `parseDiagnostics`, which did not reject strict-mode errors such as `yield*` inside a non-generator arrow IIFE, allowing a malformed spec to overwrite a core file and break subsequent `extract` invocations; (2) 443 of 765 catalog mutations in `packages/metrics/src/mutations.ts` had drifted stale after `specs/*.lion.json` extraction (including all 7 `packages/core/src/modules/array.ts` mutations) with no declarative policy ratchet preventing new stale mutations; and (3) `bun run affected --map` always re-traced all 10 packages (~18 minutes) even when only a handful of files changed.

**Decision.** Run `Bun.Transpiler` (`transformSync`) inside `validateEmittedTypeScript` in `packages/metrics/src/extract-ts.ts` so strict-mode errors like `yield*` or `await` inside non-generator/non-async closures fail extraction atomically before any file is written, with property-based tests in `packages/metrics/src/tests/extraction-guards.test.ts`. Refresh stale catalog mutations in `packages/metrics/src/mutations.ts` (bringing all `packages/core/src/modules/array.ts` mutations plus an `array/group-by` mutation and whitespace-drifted entries up to date with extracted TypeScript) and add a declarative monotonic `stale-mutation-ratchet` (`mutation_catalog` + `mutation_stale_ceiling`) in `policy/repo-invariants.json` and `packages/metrics/src/policy.ts` so no future commit can introduce a new stale mutation. Add incremental reach-map refresh (`bun run affected --map --changed`) in `packages/metrics/src/reach.ts` and `packages/metrics/affected.ts` using pure `mergeReachMap` to re-trace only changed/affected/new test files, drop deleted ones, update `commit` to `HEAD`, and persist both `out/reach/map.json` and `<git-common-dir>/lion-reach-map.json`, verified with property-based tests in `packages/metrics/src/tests/affected.test.ts`.

**Consequences.** Spec bugs that emit strict-mode `yield`/`await` errors are caught in milliseconds before overwriting generated TypeScript, preventing `extract` from ever bricking itself. `bun run mutate --in packages/core/src/modules/array.ts` catches 100% of its mutations with 0 stale entries, over 100 whitespace-drifted catalog mutations are restored, and `bun run policy` prevents stale-mutation regressions monotonically. Contributors can refresh the shared reach map in seconds via `bun run affected --map --changed` instead of re-tracing the whole monorepo.

**Alternatives considered.**

- Run full `tsc --noEmit` inside `extract` for every spec. A full TypeScript type-checker pass takes seconds per spec, whereas `Bun.Transpiler.transformSync` runs in under 1 ms per spec and catches strict-mode `yield`/`await` and ES module errors immediately.
- Fail `bun run policy` on any stale count > 0 immediately before all 300+ legacy pre-extraction mutations are rewritten. A monotonic ceiling ratchet (`mutation_stale_ceiling`, matching `spec_coverage_floor`) blocks every new stale mutation immediately while letting legacy pre-extraction mutations be ratcheted down cleanly to zero.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `extract-transpiler-strict-mode-validation`: `bun-transpiler-transform-sync-before-write`. "Run `Bun.Transpiler` (`transformSync`) inside `validateEmittedTypeScript` in `packages/metrics/src/extract-ts.ts` so strict-mode errors like `yield*` or `await` inside non-generator/non-async closures fail extraction atomically before any file is written, with property-based tests in `packages/metrics/src/tests/extraction-guards.test.ts`."
- Stated, not checked by running Lion: decided `mutation-catalog-refresh-and-stale-ratchet`: `refresh-mutations-and-enforce-monotonic-stale-ceiling-in-policy`. "Refresh stale catalog mutations in `packages/metrics/src/mutations.ts` (bringing all `packages/core/src/modules/array.ts` mutations plus an `array/group-by` mutation and whitespace-drifted entries up to date with extracted TypeScript) and add a declarative monotonic `stale-mutation-ratchet` (`mutation_catalog` + `mutation_stale_ceiling`) in `policy/repo-invariants.json` and `packages/metrics/src/policy.ts` so no future commit can introduce a new stale mutation."
- Stated, not checked by running Lion: decided `incremental-affected-reach-map-refresh`: `retrace-only-affected-and-new-tests-via-map-changed`. "Add incremental reach-map refresh (`bun run affected --map --changed`) in `packages/metrics/src/reach.ts` and `packages/metrics/affected.ts` using pure `mergeReachMap` to re-trace only changed/affected/new test files, drop deleted ones, update `commit` to `HEAD`, and persist both `out/reach/map.json` and `<git-common-dir>/lion-reach-map.json`, verified with property-based tests in `packages/metrics/src/tests/affected.test.ts`."
- Holds when Lion is run: rule `extract-rejects-strict-mode-transpile-errors` holds. "Run `Bun.Transpiler` (`transformSync`) inside `validateEmittedTypeScript` in `packages/metrics/src/extract-ts.ts` so strict-mode errors like `yield*` or `await` inside non-generator/non-async closures fail extraction atomically before any file is written, with property-based tests in `packages/metrics/src/tests/extraction-guards.test.ts`."
- Holds when Lion is run: rule `policy-enforces-monotonic-stale-mutation-ceiling` holds. "Refresh stale catalog mutations in `packages/metrics/src/mutations.ts` (bringing all `packages/core/src/modules/array.ts` mutations plus an `array/group-by` mutation and whitespace-drifted entries up to date with extracted TypeScript) and add a declarative monotonic `stale-mutation-ratchet` (`mutation_catalog` + `mutation_stale_ceiling`) in `policy/repo-invariants.json` and `packages/metrics/src/policy.ts` so no future commit can introduce a new stale mutation."
- Holds when Lion is run: rule `affected-supports-incremental-map-refresh` holds. "Add incremental reach-map refresh (`bun run affected --map --changed`) in `packages/metrics/src/reach.ts` and `packages/metrics/affected.ts` using pure `mergeReachMap` to re-trace only changed/affected/new test files, drop deleted ones, update `commit` to `HEAD`, and persist both `out/reach/map.json` and `<git-common-dir>/lion-reach-map.json`, verified with property-based tests in `packages/metrics/src/tests/affected.test.ts`."
- Holds when Lion is run: `extract-transpiler-strict-mode-guard` is `guarded`. "Run `Bun.Transpiler` (`transformSync`) inside `validateEmittedTypeScript` in `packages/metrics/src/extract-ts.ts` so strict-mode errors like `yield*` or `await` inside non-generator/non-async closures fail extraction atomically before any file is written, with property-based tests in `packages/metrics/src/tests/extraction-guards.test.ts`."
- Holds when Lion is run: `mutation-catalog-refreshed-and-policy-ratcheted` is `ratcheted`. "Refresh stale catalog mutations in `packages/metrics/src/mutations.ts` (bringing all `packages/core/src/modules/array.ts` mutations plus an `array/group-by` mutation and whitespace-drifted entries up to date with extracted TypeScript) and add a declarative monotonic `stale-mutation-ratchet` (`mutation_catalog` + `mutation_stale_ceiling`) in `policy/repo-invariants.json` and `packages/metrics/src/policy.ts` so no future commit can introduce a new stale mutation."
- Holds when Lion is run: `affected-incremental-reach-map-refresh` is `supported`. "Add incremental reach-map refresh (`bun run affected --map --changed`) in `packages/metrics/src/reach.ts` and `packages/metrics/affected.ts` using pure `mergeReachMap` to re-trace only changed/affected/new test files, drop deleted ones, update `commit` to `HEAD`, and persist both `out/reach/map.json` and `<git-common-dir>/lion-reach-map.json`, verified with property-based tests in `packages/metrics/src/tests/affected.test.ts`."

<a id="incremental-affected-reach-map-refresh"></a>

## incremental-affected-reach-map-refresh

Now: `retrace-only-affected-and-new-tests-via-map-changed`.

- 2026-12-02 `incremental-affected-reach-map-refresh`: `retrace-only-affected-and-new-tests-via-map-changed` over `always-retrace-entire-monorepo`: "Add incremental reach-map refresh (`bun run affected --map --changed`) in `packages/metrics/src/reach.ts` and `packages/metrics/affected.ts` using pure `mergeReachMap` to re-trace only changed/affected/new test files, drop deleted ones, update `commit` to `HEAD`, and persist both `out/reach/map.json` and `<git-common-dir>/lion-reach-map.json`, verified with property-based tests in `packages/metrics/src/tests/affected.test.ts`." (`transpiler-extract-guard-mutation-ratchet-and-incremental-reach.json`)

<a id="mutation-catalog-refresh-and-stale-ratchet"></a>

## mutation-catalog-refresh-and-stale-ratchet

Now: `refresh-mutations-and-enforce-monotonic-stale-ceiling-in-policy`.

- 2026-12-02 `mutation-catalog-refresh-and-stale-ratchet`: `refresh-mutations-and-enforce-monotonic-stale-ceiling-in-policy` over `allow-unbounded-mutation-staleness`: "Refresh stale catalog mutations in `packages/metrics/src/mutations.ts` (bringing all `packages/core/src/modules/array.ts` mutations plus an `array/group-by` mutation and whitespace-drifted entries up to date with extracted TypeScript) and add a declarative monotonic `stale-mutation-ratchet` (`mutation_catalog` + `mutation_stale_ceiling`) in `policy/repo-invariants.json` and `packages/metrics/src/policy.ts` so no future commit can introduce a new stale mutation." (`transpiler-extract-guard-mutation-ratchet-and-incremental-reach.json`)

<a id="ui-universal-overflow-containment-and-oracle-gate"></a>

## ui-universal-overflow-containment-and-oracle-gate

Now: `universal-css-containment-plus-datalog-stylesheet-proof-glyph-oracle-and-all-apps-gate`.

- 2026-12-02 `ui-universal-overflow-containment-and-oracle-gate`: `universal-css-containment-plus-datalog-stylesheet-proof-glyph-oracle-and-all-apps-gate` over `per-class-css-allowlist-whack-a-mole`, `single-app-manual-browser-spot-check`: "Close the entire horizontal-overflow bug class permanently across four layers. First, enforce universal CSS containment in packages/ui/src/styles.css using zero-specificity :where([class*="lion-ui-"]) { box-sizing: border-box; min-width: 0; max-width: 100%; overflow-wrap: anywhere; }, replace rigid .lion-ui-kv-grid with responsive auto-fit minimum tracks, use minmax(0, ...) in ui/split ratios, and add flex-wrap: wrap to all flex headers, summaries, and list rows. Second, add a formal Lion Datalog stylesheet verifier verifyUiStylesheet(css) in packages/ui/src/verify.ts proving universal text wrapping, universal min-width: 0, zero rigid multi-column grids, zero uncontained nowrap rules, and wrapping flex headers, while extending static ui_grid_cell_fit checking beyond ui/metric to ui/kv and general grid children. Third, upgrade BROWSER_SNAPSHOT_SCRIPT in packages/ui/src/oracle.ts from a partial selector list to a universal sweep over every visible DOM element and every visible text node via TreeWalker(SHOW_TEXT) and Range.getClientRects() feeding browser/element-overflows-container. Fourth, add an automated multi-app Playwright + Lion browser-oracle gate in packages/site-runtime/src/tests/browser-overflow.test.ts that renders all 19 apps in Studio 3-pane split (JSON open), standalone mobile 375px, and desktop 1280px with accordions expanded and tabs clicked, asserting zero container or viewport overflows." (`ui-universal-overflow-containment-and-oracle-gate.json`)

<a id="ui-universal-overflow-containment-and-oracle-gate"></a>

### Eliminate all UI text and container overflows permanently with universal CSS containment, static Datalog stylesheet proofs, universal text-glyph browser oracle, and an all-apps CI browser gate

Recorded 2026-12-02 in `history/notes/ui-universal-overflow-containment-and-oracle-gate.json`.

**Context.** After patching .lion-ui-metric overflow alone, a universal DOM and text-glyph audit across all 19 live Lion apps immediately exposed three additional real overflows: (1) p.lion-ui-proof-note.is-error in treasury-ledger-conservation and verified-escrow painting long JSON counterexample traces past card borders because overflow-wrap: anywhere was only listed on a small class allowlist; (2) dl.lion-ui-kv-grid in graph-as-code crushing 5 rigid columns to 49px on mobile 375px because .lion-ui-kv-grid still used rigid repeat(var(--ui-kv-cols), minmax(0, 1fr)); and (3) summary.lion-ui-accordion-summary in research-graph clipping span.lion-ui-badge on mobile because flex-wrap: wrap was missing. None of these were caught earlier because (a) CSS containment used fragile per-class allowlists instead of a universal rule, (b) static verification did not verify packages/ui/src/styles.css or non-metric grid/kv cells, (c) BROWSER_SNAPSHOT_SCRIPT only inspected a partial selector allowlist without checking painted text glyph rects via Range.getClientRects(), and (d) no automated test ran the browser oracle across all 19 apps and Studio 3-pane split.

**Decision.** Close the entire horizontal-overflow bug class permanently across four layers. First, enforce universal CSS containment in packages/ui/src/styles.css using zero-specificity :where([class*="lion-ui-"]) { box-sizing: border-box; min-width: 0; max-width: 100%; overflow-wrap: anywhere; }, replace rigid .lion-ui-kv-grid with responsive auto-fit minimum tracks, use minmax(0, ...) in ui/split ratios, and add flex-wrap: wrap to all flex headers, summaries, and list rows. Second, add a formal Lion Datalog stylesheet verifier verifyUiStylesheet(css) in packages/ui/src/verify.ts proving universal text wrapping, universal min-width: 0, zero rigid multi-column grids, zero uncontained nowrap rules, and wrapping flex headers, while extending static ui_grid_cell_fit checking beyond ui/metric to ui/kv and general grid children. Third, upgrade BROWSER_SNAPSHOT_SCRIPT in packages/ui/src/oracle.ts from a partial selector list to a universal sweep over every visible DOM element and every visible text node via TreeWalker(SHOW_TEXT) and Range.getClientRects() feeding browser/element-overflows-container. Fourth, add an automated multi-app Playwright + Lion browser-oracle gate in packages/site-runtime/src/tests/browser-overflow.test.ts that renders all 19 apps in Studio 3-pane split (JSON open), standalone mobile 375px, and desktop 1280px with accordions expanded and tabs clicked, asserting zero container or viewport overflows.

**Consequences.** No existing or future .lion-ui-* component can paint uncontained text past its card border; any stylesheet regression (rigid grid, uncontained nowrap, missing universal containment, non-wrapping flex bar) fails Lion Datalog verification at test/build time; the browser oracle inspects every element and painted text glyph rather than a hardcoded selector allowlist; and the automated 19-app browser test blocks any future overflow before commit.

**Alternatives considered.**

- Add .lion-ui-proof-note and .lion-ui-kv-value to the existing per-class overflow-wrap allowlist. Leaves the whack-a-mole pattern intact so the next new or unvisited component will overflow again.
- Check only a single representative app in Playwright manually. Missed real overflows in treasury-ledger-conservation, verified-escrow, graph-as-code, and research-graph.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `ui-universal-overflow-containment-and-oracle-gate`: `universal-css-containment-plus-datalog-stylesheet-proof-glyph-oracle-and-all-apps-gate`. "Close the entire horizontal-overflow bug class permanently across four layers. First, enforce universal CSS containment in packages/ui/src/styles.css using zero-specificity :where([class*="lion-ui-"]) { box-sizing: border-box; min-width: 0; max-width: 100%; overflow-wrap: anywhere; }, replace rigid .lion-ui-kv-grid with responsive auto-fit minimum tracks, use minmax(0, ...) in ui/split ratios, and add flex-wrap: wrap to all flex headers, summaries, and list rows. Second, add a formal Lion Datalog stylesheet verifier verifyUiStylesheet(css) in packages/ui/src/verify.ts proving universal text wrapping, universal min-width: 0, zero rigid multi-column grids, zero uncontained nowrap rules, and wrapping flex headers, while extending static ui_grid_cell_fit checking beyond ui/metric to ui/kv and general grid children. Third, upgrade BROWSER_SNAPSHOT_SCRIPT in packages/ui/src/oracle.ts from a partial selector list to a universal sweep over every visible DOM element and every visible text node via TreeWalker(SHOW_TEXT) and Range.getClientRects() feeding browser/element-overflows-container. Fourth, add an automated multi-app Playwright + Lion browser-oracle gate in packages/site-runtime/src/tests/browser-overflow.test.ts that renders all 19 apps in Studio 3-pane split (JSON open), standalone mobile 375px, and desktop 1280px with accordions expanded and tabs clicked, asserting zero container or viewport overflows."
- Holds when Lion is run: `ui-universal-css-containment` exists. "First, enforce universal CSS containment in packages/ui/src/styles.css using zero-specificity :where([class*="lion-ui-"]) { box-sizing: border-box; min-width: 0; max-width: 100%; overflow-wrap: anywhere; }, replace rigid .lion-ui-kv-grid with responsive auto-fit minimum tracks, use minmax(0, ...) in ui/split ratios, and add flex-wrap: wrap to all flex headers, summaries, and list rows."
- Holds when Lion is run: rule `ui-css-enforces-universal-containment` holds. "First, enforce universal CSS containment in packages/ui/src/styles.css using zero-specificity :where([class*="lion-ui-"]) { box-sizing: border-box; min-width: 0; max-width: 100%; overflow-wrap: anywhere; }, replace rigid .lion-ui-kv-grid with responsive auto-fit minimum tracks, use minmax(0, ...) in ui/split ratios, and add flex-wrap: wrap to all flex headers, summaries, and list rows."
- Holds when Lion is run: `ui-static-stylesheet-containment-proof` exists. "Second, add a formal Lion Datalog stylesheet verifier verifyUiStylesheet(css) in packages/ui/src/verify.ts proving universal text wrapping, universal min-width: 0, zero rigid multi-column grids, zero uncontained nowrap rules, and wrapping flex headers, while extending static ui_grid_cell_fit checking beyond ui/metric to ui/kv and general grid children."
- Holds when Lion is run: rule `ui-verify-proves-stylesheet-containment` holds. "Second, add a formal Lion Datalog stylesheet verifier verifyUiStylesheet(css) in packages/ui/src/verify.ts proving universal text wrapping, universal min-width: 0, zero rigid multi-column grids, zero uncontained nowrap rules, and wrapping flex headers, while extending static ui_grid_cell_fit checking beyond ui/metric to ui/kv and general grid children."
- Holds when Lion is run: `ui-universal-browser-glyph-oracle` exists. "Third, upgrade BROWSER_SNAPSHOT_SCRIPT in packages/ui/src/oracle.ts from a partial selector list to a universal sweep over every visible DOM element and every visible text node via TreeWalker(SHOW_TEXT) and Range.getClientRects() feeding browser/element-overflows-container."
- Holds when Lion is run: rule `ui-oracle-sweeps-all-elements-and-glyphs` holds. "Third, upgrade BROWSER_SNAPSHOT_SCRIPT in packages/ui/src/oracle.ts from a partial selector list to a universal sweep over every visible DOM element and every visible text node via TreeWalker(SHOW_TEXT) and Range.getClientRects() feeding browser/element-overflows-container."
- Holds when Lion is run: `site-all-apps-browser-overflow-gate` exists. "Fourth, add an automated multi-app Playwright + Lion browser-oracle gate in packages/site-runtime/src/tests/browser-overflow.test.ts that renders all 19 apps in Studio 3-pane split (JSON open), standalone mobile 375px, and desktop 1280px with accordions expanded and tabs clicked, asserting zero container or viewport overflows."
- Holds when Lion is run: rule `site-tests-gate-all-apps-for-overflow` holds. "Fourth, add an automated multi-app Playwright + Lion browser-oracle gate in packages/site-runtime/src/tests/browser-overflow.test.ts that renders all 19 apps in Studio 3-pane split (JSON open), standalone mobile 375px, and desktop 1280px with accordions expanded and tabs clicked, asserting zero container or viewport overflows."

<a id="reach-trace-timeout-scaling"></a>

## reach-trace-timeout-scaling

Now: `scale-timeouts-only-under-v8-reach-tracing`.

- 2026-12-02 `reach-trace-timeout-scaling`: `scale-timeouts-only-under-v8-reach-tracing` over `raise-normal-test-timeouts-permanently`: "Scale vitest `testTimeout` and `hookTimeout` in `packages/metrics/src/reach.ts` via a pure `scaledTraceTimeout` helper (`TRACE_TIMEOUT_SCALE = 4`, floor `360_000 ms`) and pass `LION_TRACE_TIMEOUT_SCALE` in `traceVitest`'s environment, with `packages/metrics/src/tests/research-skill.test.ts` multiplying its explicit per-test timeouts by `LION_TRACE_TIMEOUT_SCALE` (defaulting to `1` during normal test runs)." (`trace-timeout-scaling-and-regen-convergence.json`)

<a id="trace-timeout-scaling-and-regen-convergence"></a>

### V8 reach-trace timeout scaling and single-command regen history convergence

Recorded 2026-12-02 in `history/notes/trace-timeout-scaling-and-regen-convergence.json`.

**Context.** Running `bun run affected --map` and `bun run regen --resolve-generated` after landing `dev-ergonomics-friction-fixes` surfaced two remaining tooling friction points: (1) V8 precise-coverage tracing in `packages/metrics/src/reach-trace.ts` adds ~2-3x overhead to 200-300-run property suites (`packages/history/src/tests/research.test.ts` and `packages/metrics/src/tests/research-skill.test.ts`), hitting vitest's fixed `testTimeout` (120 s) and per-test `timeout: 60_000` caps so `refusedMap` aborts map generation even though all normal tests pass; and (2) during merges where `docs/changelog.html` template structure changed across branches, `bun run regen --resolve-generated` ran `history write`, which evaluated doc-navigation probes against the pre-merge `docs/changelog.html` before overwriting it and exited non-zero, requiring a manual second `history write` pass to reach the fixed point.

**Decision.** Scale vitest `testTimeout` and `hookTimeout` in `packages/metrics/src/reach.ts` via a pure `scaledTraceTimeout` helper (`TRACE_TIMEOUT_SCALE = 4`, floor `360_000 ms`) and pass `LION_TRACE_TIMEOUT_SCALE` in `traceVitest`'s environment, with `packages/metrics/src/tests/research-skill.test.ts` multiplying its explicit per-test timeouts by `LION_TRACE_TIMEOUT_SCALE` (defaulting to `1` during normal test runs). Add a pure `shouldRetryHistoryWrite` helper and `HISTORY_OUTPUT_FILES` list in `packages/metrics/src/regen.ts` so `packages/metrics/regen.ts` runs at most one convergence pass of `history write` when the first pass exited non-zero while mutating `CHANGELOG.md`, `DECISIONS.md`, or `docs/changelog.html`.

**Consequences.** `bun run affected --map` completes reliably across all packages under V8 coverage instrumentation without weakening normal test timeouts, and `bun run regen --resolve-generated` converges changelog/decision outputs in a single command even when self-referencing doc probes inspect `docs/changelog.html`, while still failing fast on any real history violation.

**Alternatives considered.**

- Raise normal test timeouts permanently across `vitest.config.ts` and `research-skill.test.ts`. Permanently inflating normal test timeouts delays detection of genuine infinite loops or regressions in regular `bun run test` runs; scaling only when `LION_TRACE_TIMEOUT_SCALE` is set by `traceVitest` keeps normal runs strict.
- Unconditionally run `history write` twice inside `bun run regen`. Running `history write` twice unconditionally wastes time on every normal `bun run regen`; checking whether `HISTORY_OUTPUT_FILES` actually changed on a non-zero exit triggers a convergence pass only when needed.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `reach-trace-timeout-scaling`: `scale-timeouts-only-under-v8-reach-tracing`. "Scale vitest `testTimeout` and `hookTimeout` in `packages/metrics/src/reach.ts` via a pure `scaledTraceTimeout` helper (`TRACE_TIMEOUT_SCALE = 4`, floor `360_000 ms`) and pass `LION_TRACE_TIMEOUT_SCALE` in `traceVitest`'s environment, with `packages/metrics/src/tests/research-skill.test.ts` multiplying its explicit per-test timeouts by `LION_TRACE_TIMEOUT_SCALE` (defaulting to `1` during normal test runs)."
- Stated, not checked by running Lion: decided `regen-history-convergence-pass`: `conditional-single-convergence-retry-when-history-outputs-changed`. "Add a pure `shouldRetryHistoryWrite` helper and `HISTORY_OUTPUT_FILES` list in `packages/metrics/src/regen.ts` so `packages/metrics/regen.ts` runs at most one convergence pass of `history write` when the first pass exited non-zero while mutating `CHANGELOG.md`, `DECISIONS.md`, or `docs/changelog.html`."
- Holds when Lion is run: rule `reach-trace-scales-vitest-timeouts` holds. "Scale vitest `testTimeout` and `hookTimeout` in `packages/metrics/src/reach.ts` via a pure `scaledTraceTimeout` helper (`TRACE_TIMEOUT_SCALE = 4`, floor `360_000 ms`) and pass `LION_TRACE_TIMEOUT_SCALE` in `traceVitest`'s environment, with `packages/metrics/src/tests/research-skill.test.ts` multiplying its explicit per-test timeouts by `LION_TRACE_TIMEOUT_SCALE` (defaulting to `1` during normal test runs)."
- Holds when Lion is run: rule `regen-converges-history-write-in-one-command` holds. "Add a pure `shouldRetryHistoryWrite` helper and `HISTORY_OUTPUT_FILES` list in `packages/metrics/src/regen.ts` so `packages/metrics/regen.ts` runs at most one convergence pass of `history write` when the first pass exited non-zero while mutating `CHANGELOG.md`, `DECISIONS.md`, or `docs/changelog.html`."
- Holds when Lion is run: `reach-trace-timeout-scaling` is `scaled`. "Scale vitest `testTimeout` and `hookTimeout` in `packages/metrics/src/reach.ts` via a pure `scaledTraceTimeout` helper (`TRACE_TIMEOUT_SCALE = 4`, floor `360_000 ms`) and pass `LION_TRACE_TIMEOUT_SCALE` in `traceVitest`'s environment, with `packages/metrics/src/tests/research-skill.test.ts` multiplying its explicit per-test timeouts by `LION_TRACE_TIMEOUT_SCALE` (defaulting to `1` during normal test runs)."
- Holds when Lion is run: `regen-history-convergence` is `convergent`. "Add a pure `shouldRetryHistoryWrite` helper and `HISTORY_OUTPUT_FILES` list in `packages/metrics/src/regen.ts` so `packages/metrics/regen.ts` runs at most one convergence pass of `history write` when the first pass exited non-zero while mutating `CHANGELOG.md`, `DECISIONS.md`, or `docs/changelog.html`."

<a id="regen-history-convergence-pass"></a>

## regen-history-convergence-pass

Now: `conditional-single-convergence-retry-when-history-outputs-changed`.

- 2026-12-02 `regen-history-convergence-pass`: `conditional-single-convergence-retry-when-history-outputs-changed` over `unconditional-double-history-write`: "Add a pure `shouldRetryHistoryWrite` helper and `HISTORY_OUTPUT_FILES` list in `packages/metrics/src/regen.ts` so `packages/metrics/regen.ts` runs at most one convergence pass of `history write` when the first pass exited non-zero while mutating `CHANGELOG.md`, `DECISIONS.md`, or `docs/changelog.html`." (`trace-timeout-scaling-and-regen-convergence.json`)

<a id="biome-exclude-json-files"></a>

## biome-exclude-json-files

Now: `exclude-all-json-files-from-biome-and-pre-commit-ultracite`.

- 2026-12-02 `biome-exclude-json-files`: `exclude-all-json-files-from-biome-and-pre-commit-ultracite` over `raise-biome-max-size-for-json`: "Remove all `.json` entries from `biome.jsonc` and add an explicit `"!!**/*.json"` exclusion so Ultracite/Biome never analyzes or reformats `.json` files, and filter `.json` files out of `STAGED_FILES` before invoking `ultracite fix` in `.husky/pre-commit`." (`biome-exclude-json-files.json`)

<a id="biome-exclude-json-files"></a>

### Exclude .json files from Ultracite and Biome analysis

Recorded 2026-12-02 in `history/notes/biome-exclude-json-files.json`.

**Context.** Lion programs, specs (`specs/*.lion.json`), docs models (`docs-model/**`), research models (`research/**`), and the project record (`history/research/probes.json`, now >1 MiB) are all `.json` files. Running Ultracite/Biome over `.json` files added unnecessary lint/formatting noise (including Biome's `1.0 MiB` `files.maxSize` warnings on `probes.json`) and slowed staged formatting without catching TypeScript issues.

**Decision.** Remove all `.json` entries from `biome.jsonc` and add an explicit `"!!**/*.json"` exclusion so Ultracite/Biome never analyzes or reformats `.json` files, and filter `.json` files out of `STAGED_FILES` before invoking `ultracite fix` in `.husky/pre-commit`.

**Consequences.** `bun run check`, `bun run fix`, and `.husky/pre-commit` skip all `.json` files cleanly with zero `files.maxSize` warnings and faster formatting, while keeping TypeScript, TSX, CSS, HTML, JS, and Markdown checks intact.

**Alternatives considered.**

- Raise `files.maxSize` in `biome.jsonc` to keep linting `.json` files. Lion's `.json` files are declarative Lion programs, specs, and project-record data validated by Lion's own tooling rather than Biome; excluding `.json` cleanly avoids both size limits and unwanted JSON reformatting.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `biome-exclude-json-files`: `exclude-all-json-files-from-biome-and-pre-commit-ultracite`. "Remove all `.json` entries from `biome.jsonc` and add an explicit `"!!**/*.json"` exclusion so Ultracite/Biome never analyzes or reformats `.json` files, and filter `.json` files out of `STAGED_FILES` before invoking `ultracite fix` in `.husky/pre-commit`."
- Holds when Lion is run: rule `json-files-not-analyzed-by-biome` holds. "Remove all `.json` entries from `biome.jsonc` and add an explicit `"!!**/*.json"` exclusion so Ultracite/Biome never analyzes or reformats `.json` files, and filter `.json` files out of `STAGED_FILES` before invoking `ultracite fix` in `.husky/pre-commit`."
- Holds when Lion is run: `biome-json-excluded` is `excluded`. "Remove all `.json` entries from `biome.jsonc` and add an explicit `"!!**/*.json"` exclusion so Ultracite/Biome never analyzes or reformats `.json` files, and filter `.json` files out of `STAGED_FILES` before invoking `ultracite fix` in `.husky/pre-commit`."

<a id="history-plan-schema-validation"></a>

## history-plan-schema-validation

Now: `validate-plan-claims-against-frame-schema`.

- 2026-12-02 `history-plan-schema-validation`: `validate-plan-claims-against-frame-schema` over `duplicated-typescript-schema-lists`: "Upgrade packages/history/src/plan.ts to load the Says, Area, and FeatureKind schemas directly from history/research/steps/01-frame.src.json and validate every plan claim and referenced probe up front, reporting [SCHEMA] errors and blocking plan_complete in under a second, and remove the stale docs/lion-ui.js entry from packages/metrics/src/regen.ts." (`history-plan-schema-validation.json`)

<a id="history-plan-schema-validation"></a>

### Validate plan claims and probes against 01-frame.src.json in history plan and drop stale docs/lion-ui.js from regen

Recorded 2026-12-02 in `history/notes/history-plan-schema-validation.json`.

**Context.** Running bun run history plan <topic> only evaluated plan-rules.json and never checked claim says objects or referenced probe areas and kinds against history/research/steps/01-frame.src.json (Says, Area, FeatureKind), so schema typos like area "ui" passed history plan and only failed much later during bun run history write. Additionally, packages/metrics/src/regen.ts still listed the removed docs/lion-ui.js in STATIC_GENERATED_FILES.

**Decision.** Upgrade packages/history/src/plan.ts to load the Says, Area, and FeatureKind schemas directly from history/research/steps/01-frame.src.json and validate every plan claim and referenced probe up front, reporting [SCHEMA] errors and blocking plan_complete in under a second, and remove the stale docs/lion-ui.js entry from packages/metrics/src/regen.ts.

**Consequences.** Plan claim and probe schema typos fail immediately in bun run history plan <topic> with clear [SCHEMA] diagnostics instead of late in bun run history write, and regen.ts tracks only live generated assets.

**Alternatives considered.**

- Duplicate the Area and FeatureKind lists in TypeScript inside plan.ts. Duplicates the source of truth in history/research/steps/01-frame.src.json and risks schema drift.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `history-plan-schema-validation`: `validate-plan-claims-against-frame-schema`. "Upgrade packages/history/src/plan.ts to load the Says, Area, and FeatureKind schemas directly from history/research/steps/01-frame.src.json and validate every plan claim and referenced probe up front, reporting [SCHEMA] errors and blocking plan_complete in under a second, and remove the stale docs/lion-ui.js entry from packages/metrics/src/regen.ts."
- Holds when Lion is run: `history-plan-schema-validation` exists. "Upgrade packages/history/src/plan.ts to load the Says, Area, and FeatureKind schemas directly from history/research/steps/01-frame.src.json and validate every plan claim and referenced probe up front, reporting [SCHEMA] errors and blocking plan_complete in under a second"
- Holds when Lion is run: rule `history-plan-validates-says-and-area` holds. "Upgrade packages/history/src/plan.ts to load the Says, Area, and FeatureKind schemas directly from history/research/steps/01-frame.src.json and validate every plan claim and referenced probe up front, reporting [SCHEMA] errors and blocking plan_complete in under a second"
- Holds when Lion is run: rule `regen-lists-only-live-generated-files` holds. "and remove the stale docs/lion-ui.js entry from packages/metrics/src/regen.ts."

<a id="affected-non-runtime-root-files"></a>

## affected-non-runtime-root-files

Now: `exclude-declared-non-runtime-root-files-in-affected-rules`.

- 2026-12-02 `affected-non-runtime-root-files`: `exclude-declared-non-runtime-root-files-in-affected-rules` over `allowlist-only-known-runtime-root-files`: "Declare a `non_runtime_root` relation in `packages/metrics/src/affected.json` (`biome.jsonc`, `.gitignore`, `.mcp.json`, `LICENSE`, `skills-lock.json`) guarded by `["not", ["non_runtime_root", "?f"]]` in the root fallback rule, and expose a single-source-of-truth `NON_RUNTIME_ROOT_FILES` / `isRuntimeRootFile` helper in `packages/metrics/src/affected.ts` used by `packages/metrics/affected.ts` so unmapped non-runtime root files only trigger `reads_repository` checks and tests that explicitly reach them while unmapped runtime root configs (`package.json`, `bun.lock`, `tsconfig.json`, `turbo.json`, `vitest.shared.ts`, etc.) still run every test." (`affected-root-and-grid-sharding.json`)

<a id="affected-root-and-grid-sharding"></a>

### Exclude non-runtime root files from affected blast radius and shard interop grid tests

Recorded 2026-12-02 in `history/notes/affected-root-and-grid-sharding.json`.

**Context.** Two CI/pre-commit test-execution bottlenecks surfaced during multi-worktree development: (1) `packages/metrics/src/affected.json` treated every unmapped non-Markdown root file (including lint/editor/ignore/license configs like `biome.jsonc`, `.gitignore`, `.mcp.json`, `LICENSE`, and `skills-lock.json`) as affecting every test in the monorepo, causing a Biome config edit to trigger a ~20-minute full-repo test run even though no runtime code changed; and (2) as Lion's interop grid grew to 131 expressions across 18 positions (2,358 cells), the single 100-run `grid.test.ts` property reached ~295 s (98.5% of its 300 s timeout), while `reasoning-skill.test.ts` overrode `vitest.shared.ts`'s 120 s timeout downward to 60 s without scaling under `LION_TRACE_TIMEOUT_SCALE`, causing timeout flakes under concurrent worktree load.

**Decision.** Declare a `non_runtime_root` relation in `packages/metrics/src/affected.json` (`biome.jsonc`, `.gitignore`, `.mcp.json`, `LICENSE`, `skills-lock.json`) guarded by `["not", ["non_runtime_root", "?f"]]` in the root fallback rule, and expose a single-source-of-truth `NON_RUNTIME_ROOT_FILES` / `isRuntimeRootFile` helper in `packages/metrics/src/affected.ts` used by `packages/metrics/affected.ts` so unmapped non-runtime root files only trigger `reads_repository` checks and tests that explicitly reach them while unmapped runtime root configs (`package.json`, `bun.lock`, `tsconfig.json`, `turbo.json`, `vitest.shared.ts`, etc.) still run every test. Add `partitionExpressions` and `runGridFor` in `packages/metrics/src/grid.ts` to shard the 131-expression interop grid property in `packages/metrics/src/tests/grid.test.ts` across 4 balanced expression slices (preserving all 100 runs per slice across every expression and position), add `traceTimeoutScale` / `scaledTestTimeout` in `packages/metrics/src/reach.ts`, and give both `grid.test.ts` and `reasoning-skill.test.ts` load-safe, trace-scaled per-test timeouts.

**Consequences.** Editing `biome.jsonc` or other non-runtime root metadata files no longer forces a full-monorepo test sweep in `bun run affected --run` while preserving sound test selection for runtime root configs and directly reaching tests/probes. Each sharded interop grid test finishes in a quarter of the single-test duration with generous timeout headroom, and `reasoning-skill.test.ts` matches `vitest.shared.ts`'s 120 s baseline while scaling cleanly under V8 reach tracing, eliminating concurrent-load timeout flakes without reducing property coverage.

**Alternatives considered.**

- Allowlist only specific runtime root files in `affected.json` instead of excluding known non-runtime root files. An allowlist would silently miss a newly added runtime/build/test root config file; excluding known non-runtime metadata files via `non_runtime_root` stays fail-safe for any future unknown root config.
- Reduce `arbitrary.runs` in `grid.test.ts` and `reasoning-skill.test.ts` to fit inside old timeouts. Cutting property runs weakens test thoroughness; sharding `grid.test.ts` by expression slices via `partitionExpressions` and restoring `120_000 ms` trace-scaled headroom in `reasoning-skill.test.ts` preserves 100% of property runs.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `affected-non-runtime-root-files`: `exclude-declared-non-runtime-root-files-in-affected-rules`. "Declare a `non_runtime_root` relation in `packages/metrics/src/affected.json` (`biome.jsonc`, `.gitignore`, `.mcp.json`, `LICENSE`, `skills-lock.json`) guarded by `["not", ["non_runtime_root", "?f"]]` in the root fallback rule, and expose a single-source-of-truth `NON_RUNTIME_ROOT_FILES` / `isRuntimeRootFile` helper in `packages/metrics/src/affected.ts` used by `packages/metrics/affected.ts` so unmapped non-runtime root files only trigger `reads_repository` checks and tests that explicitly reach them while unmapped runtime root configs (`package.json`, `bun.lock`, `tsconfig.json`, `turbo.json`, `vitest.shared.ts`, etc.) still run every test."
- Stated, not checked by running Lion: decided `grid-sharding-and-slow-test-headroom`: `shard-grid-property-and-use-trace-scaled-timeouts`. "Add `partitionExpressions` and `runGridFor` in `packages/metrics/src/grid.ts` to shard the 131-expression interop grid property in `packages/metrics/src/tests/grid.test.ts` across 4 balanced expression slices (preserving all 100 runs per slice across every expression and position), add `traceTimeoutScale` / `scaledTestTimeout` in `packages/metrics/src/reach.ts`, and give both `grid.test.ts` and `reasoning-skill.test.ts` load-safe, trace-scaled per-test timeouts."
- Holds when Lion is run: rule `affected-excludes-non-runtime-root-blast-radius` holds. "Declare a `non_runtime_root` relation in `packages/metrics/src/affected.json` (`biome.jsonc`, `.gitignore`, `.mcp.json`, `LICENSE`, `skills-lock.json`) guarded by `["not", ["non_runtime_root", "?f"]]` in the root fallback rule, and expose a single-source-of-truth `NON_RUNTIME_ROOT_FILES` / `isRuntimeRootFile` helper in `packages/metrics/src/affected.ts` used by `packages/metrics/affected.ts` so unmapped non-runtime root files only trigger `reads_repository` checks and tests that explicitly reach them while unmapped runtime root configs (`package.json`, `bun.lock`, `tsconfig.json`, `turbo.json`, `vitest.shared.ts`, etc.) still run every test."
- Holds when Lion is run: rule `grid-sharded-and-slow-property-tests-scaled` holds. "Add `partitionExpressions` and `runGridFor` in `packages/metrics/src/grid.ts` to shard the 131-expression interop grid property in `packages/metrics/src/tests/grid.test.ts` across 4 balanced expression slices (preserving all 100 runs per slice across every expression and position), add `traceTimeoutScale` / `scaledTestTimeout` in `packages/metrics/src/reach.ts`, and give both `grid.test.ts` and `reasoning-skill.test.ts` load-safe, trace-scaled per-test timeouts."
- Holds when Lion is run: `affected-non-runtime-root-files` is `excluded`. "Declare a `non_runtime_root` relation in `packages/metrics/src/affected.json` (`biome.jsonc`, `.gitignore`, `.mcp.json`, `LICENSE`, `skills-lock.json`) guarded by `["not", ["non_runtime_root", "?f"]]` in the root fallback rule, and expose a single-source-of-truth `NON_RUNTIME_ROOT_FILES` / `isRuntimeRootFile` helper in `packages/metrics/src/affected.ts` used by `packages/metrics/affected.ts` so unmapped non-runtime root files only trigger `reads_repository` checks and tests that explicitly reach them while unmapped runtime root configs (`package.json`, `bun.lock`, `tsconfig.json`, `turbo.json`, `vitest.shared.ts`, etc.) still run every test."
- Holds when Lion is run: `grid-sharded-and-slow-tests-scaled` is `sharded-and-scaled`. "Add `partitionExpressions` and `runGridFor` in `packages/metrics/src/grid.ts` to shard the 131-expression interop grid property in `packages/metrics/src/tests/grid.test.ts` across 4 balanced expression slices (preserving all 100 runs per slice across every expression and position), add `traceTimeoutScale` / `scaledTestTimeout` in `packages/metrics/src/reach.ts`, and give both `grid.test.ts` and `reasoning-skill.test.ts` load-safe, trace-scaled per-test timeouts."

<a id="grid-sharding-and-slow-test-headroom"></a>

## grid-sharding-and-slow-test-headroom

Now: `shard-grid-property-and-use-trace-scaled-timeouts`.

- 2026-12-02 `grid-sharding-and-slow-test-headroom`: `shard-grid-property-and-use-trace-scaled-timeouts` over `reduce-property-runs-to-fit-old-timeouts`: "Add `partitionExpressions` and `runGridFor` in `packages/metrics/src/grid.ts` to shard the 131-expression interop grid property in `packages/metrics/src/tests/grid.test.ts` across 4 balanced expression slices (preserving all 100 runs per slice across every expression and position), add `traceTimeoutScale` / `scaledTestTimeout` in `packages/metrics/src/reach.ts`, and give both `grid.test.ts` and `reasoning-skill.test.ts` load-safe, trace-scaled per-test timeouts." (`affected-root-and-grid-sharding.json`)

<a id="research-single-process-replay-and-ontology"></a>

## research-single-process-replay-and-ontology

Now: `single-cli-batch-replay-and-decision-coupled-ontology`.

- 2026-12-02 `research-single-process-replay-and-ontology`: `single-cli-batch-replay-and-decision-coupled-ontology` over `direct-core-import-in-replay-script`: "Update `skills/lion-research/scripts/replay.mjs` (`replaySteps`) to pass all step files in a single `lion` CLI invocation against one in-memory database (falling back to step-by-step invocations only if an older CLI rejects multiple file arguments or fails without naming a step), and upgrade `research/steps/01-frame.src.json` with typed caveats (`concern_meta`), `disables` → `breaks_composability` (`defer (breaks composability)`), `duplicates` → `unmitigated_complexity` (`defer (high complexity)`), `needs_gate`/`mitigation`, and `alternative_in_lion`." (`research-single-process-replay-and-ontology.json`)

<a id="research-single-process-replay-and-ontology"></a>

### Single-process batch replay in lion-research and decision-coupled research ontology

Recorded 2026-12-02 in `history/notes/research-single-process-replay-and-ontology.json`.

**Context.** Replaying the 105-step `research/` model spawned 105 separate Lion CLI processes and serialized `model.json` 105 times (~4 minutes), even though `@lionlang/cli` already evaluates multiple positional program files in order against one in-memory `LogicDatabase`. In parallel, the shared research ontology (`research/steps/01-frame.src.json`) treated `caveat` as purely decorative, never coupling Lion's Goal #1 (deep-integration composability) or Goal #2 (avoiding dual-path complexity) into `verdict`, `to_build`, or `passed_over`.

**Decision.** Update `skills/lion-research/scripts/replay.mjs` (`replaySteps`) to pass all step files in a single `lion` CLI invocation against one in-memory database (falling back to step-by-step invocations only if an older CLI rejects multiple file arguments or fails without naming a step), and upgrade `research/steps/01-frame.src.json` with typed caveats (`concern_meta`), `disables` → `breaks_composability` (`defer (breaks composability)`), `duplicates` → `unmitigated_complexity` (`defer (high complexity)`), `needs_gate`/`mitigation`, and `alternative_in_lion`.

**Consequences.** Full 105-step `research/` replay drops from ~245 s to 4.42 s under Bun (~55x faster) with byte-identical `model.json` output, and future research runs automatically separate inherent limits, threshold-gated tradeoffs, dual-path complexity deferrals, and composability breaks.

**Alternatives considered.**

- Import `@lionlang/core` directly inside `skills/lion-research/scripts/replay.mjs`. Violates the recorded decision that skill scripts always invoke `LION_CLI` or published `@lionlang/cli` rather than coupling to a local copy of `@lionlang/core`.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `research-single-process-replay-and-ontology`: `single-cli-batch-replay-and-decision-coupled-ontology`. "Update `skills/lion-research/scripts/replay.mjs` (`replaySteps`) to pass all step files in a single `lion` CLI invocation against one in-memory database (falling back to step-by-step invocations only if an older CLI rejects multiple file arguments or fails without naming a step), and upgrade `research/steps/01-frame.src.json` with typed caveats (`concern_meta`), `disables` → `breaks_composability` (`defer (breaks composability)`), `duplicates` → `unmitigated_complexity` (`defer (high complexity)`), `needs_gate`/`mitigation`, and `alternative_in_lion`."
- Holds when Lion is run: rule `research-replay-single-invocation-and-typed-ontology` holds. "Update `skills/lion-research/scripts/replay.mjs` (`replaySteps`) to pass all step files in a single `lion` CLI invocation against one in-memory database (falling back to step-by-step invocations only if an older CLI rejects multiple file arguments or fails without naming a step), and upgrade `research/steps/01-frame.src.json` with typed caveats (`concern_meta`), `disables` → `breaks_composability` (`defer (breaks composability)`), `duplicates` → `unmitigated_complexity` (`defer (high complexity)`), `needs_gate`/`mitigation`, and `alternative_in_lion`."
- Holds when Lion is run: `research-replay-batch-mode` is `single-invocation`. "Update `skills/lion-research/scripts/replay.mjs` (`replaySteps`) to pass all step files in a single `lion` CLI invocation against one in-memory database (falling back to step-by-step invocations only if an older CLI rejects multiple file arguments or fails without naming a step), and upgrade `research/steps/01-frame.src.json` with typed caveats (`concern_meta`), `disables` → `breaks_composability` (`defer (breaks composability)`), `duplicates` → `unmitigated_complexity` (`defer (high complexity)`), `needs_gate`/`mitigation`, and `alternative_in_lion`."
- Holds when Lion is run: `research-ontology-composability-complexity` is `decision-coupled`. "Update `skills/lion-research/scripts/replay.mjs` (`replaySteps`) to pass all step files in a single `lion` CLI invocation against one in-memory database (falling back to step-by-step invocations only if an older CLI rejects multiple file arguments or fails without naming a step), and upgrade `research/steps/01-frame.src.json` with typed caveats (`concern_meta`), `disables` → `breaks_composability` (`defer (breaks composability)`), `duplicates` → `unmitigated_complexity` (`defer (high complexity)`), `needs_gate`/`mitigation`, and `alternative_in_lion`."

<a id="why-suspended-lambda-affected-only-and-docs-build"></a>

## why-suspended-lambda-affected-only-and-docs-build

Now: `treat-suspended-lambdas-like-functions-in-has-unbound-plus-affected-only-and-turbo-docs`.

- 2026-12-02 `why-suspended-lambda-affected-only-and-docs-build`: `treat-suspended-lambdas-like-functions-in-has-unbound-plus-affected-only-and-turbo-docs` over `add-grid-exception-for-why-db-as-of`, `remove-has-unbound-and-break-fact-data-error`: "Resolve all three from first principles without adding exceptions. First, update hasUnbound() in specs/model.lion.json so a suspended lambda (DeferredCall with callee === 'lambda') is treated like a plain Function value (returning false, since lambdas own their inner logic variables and resolve captured outer bindings when called), while preserving the data-only error for truly unbound argument terms such as ['why', ['note', ['number/add', '?x', 1]]], and regenerate packages/core/src/logic/model.ts via bun run extract --changed so why composes cleanly with db/as-of, db/since, db/filter, and any suspended lambda. Second, add --only <files> to bun run affected --map (parseOnlyTargets and preserveCommit in packages/metrics/src/reach.ts plus --only wiring in packages/metrics/affected.ts) so newly added or edited tests update the reach map in seconds without falsifying the map commit, and scale grid.test.ts's 300s timeout under high host CPU load via loadScaledTimeout. Third, declare a docs task with dependsOn ["^build"] in turbo.json (removing stale ../../docs/lion-ui.js) and route root package.json's docs script through turbo run docs --filter=@lionlang/site-runtime so @lionlang/core is always fresh before generating docs." (`why-suspended-lambda-affected-only-and-docs-build.json`)

<a id="why-suspended-lambda-affected-only-and-docs-build"></a>

### Fix why with suspended lambdas (db/as-of), add affected --map --only, scale grid.test.ts timeout under load, and auto-build dependencies in bun run docs

Recorded 2026-12-02 in `history/notes/why-suspended-lambda-affected-only-and-docs-build.json`.

**Context.** Three concrete issues surfaced during development: (1) pairs.test.ts falsified db/as-of nested inside why (why of a row of db/as-of temporal view) with 'Facts may only contain data ... which waits for a logic variable' because hasUnbound() in specs/model.lion.json returned false for plain Function values, isQuestion, and some, but did not return false for a suspended lambda (DeferredCall with callee === 'lambda'), causing explained() to misclassify a lambda's own inner logic variables as unbound outer variables and skip evaluating the argument; (2) adding a targeted test file like regen.test.ts could not update the reach map without re-tracing hundreds of files via --map --changed, while grid.test.ts hit its fixed 300s timeout under concurrent worktree CPU load; and (3) bun run docs invoked build-docs.ts directly without ensuring @lionlang/core/dist was rebuilt after pulling new stdlib functions.

**Decision.** Resolve all three from first principles without adding exceptions. First, update hasUnbound() in specs/model.lion.json so a suspended lambda (DeferredCall with callee === 'lambda') is treated like a plain Function value (returning false, since lambdas own their inner logic variables and resolve captured outer bindings when called), while preserving the data-only error for truly unbound argument terms such as ['why', ['note', ['number/add', '?x', 1]]], and regenerate packages/core/src/logic/model.ts via bun run extract --changed so why composes cleanly with db/as-of, db/since, db/filter, and any suspended lambda. Second, add --only <files> to bun run affected --map (parseOnlyTargets and preserveCommit in packages/metrics/src/reach.ts plus --only wiring in packages/metrics/affected.ts) so newly added or edited tests update the reach map in seconds without falsifying the map commit, and scale grid.test.ts's 300s timeout under high host CPU load via loadScaledTimeout. Third, declare a docs task with dependsOn ["^build"] in turbo.json (removing stale ../../docs/lion-ui.js) and route root package.json's docs script through turbo run docs --filter=@lionlang/site-runtime so @lionlang/core is always fresh before generating docs.

**Consequences.** why evaluates nested db/as-of, db/since, db/filter, and suspended lambdas identically in plain code, queries, rules, and find with zero new grid exceptions while keeping the existing data-only error contract for truly unbound why arguments; affected --map --only updates reach entries for specific tests in seconds; grid.test.ts no longer flakes on 300s wall-clock limits under heavy host load; and bun run docs never fails with stale-dist UnboundNameError after pulling new stdlib additions.

**Alternatives considered.**

- Add db/as-of inside why to KNOWN grid exceptions in grid-cases.ts. Masks a genuine composition bug in hasUnbound()/explained() instead of treating suspended lambdas uniformly with plain functions.
- Remove hasUnbound() and always evaluate why arguments via tupleOf(). Breaks the existing fact-data.test.ts contract for ['why', ['note', ['number/add', '?x', 1]]] in plain code, which expects 'Facts may only contain data ... which waits for a logic variable' rather than a type error from number/add.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `why-suspended-lambda-affected-only-and-docs-build`: `treat-suspended-lambdas-like-functions-in-has-unbound-plus-affected-only-and-turbo-docs`. "Resolve all three from first principles without adding exceptions. First, update hasUnbound() in specs/model.lion.json so a suspended lambda (DeferredCall with callee === 'lambda') is treated like a plain Function value (returning false, since lambdas own their inner logic variables and resolve captured outer bindings when called), while preserving the data-only error for truly unbound argument terms such as ['why', ['note', ['number/add', '?x', 1]]], and regenerate packages/core/src/logic/model.ts via bun run extract --changed so why composes cleanly with db/as-of, db/since, db/filter, and any suspended lambda. Second, add --only <files> to bun run affected --map (parseOnlyTargets and preserveCommit in packages/metrics/src/reach.ts plus --only wiring in packages/metrics/affected.ts) so newly added or edited tests update the reach map in seconds without falsifying the map commit, and scale grid.test.ts's 300s timeout under high host CPU load via loadScaledTimeout. Third, declare a docs task with dependsOn ["^build"] in turbo.json (removing stale ../../docs/lion-ui.js) and route root package.json's docs script through turbo run docs --filter=@lionlang/site-runtime so @lionlang/core is always fresh before generating docs."
- Holds when Lion is run: rule `why-evaluates-suspended-lambdas-like-plain-code` holds. "First, update hasUnbound() in specs/model.lion.json so a suspended lambda (DeferredCall with callee === 'lambda') is treated like a plain Function value (returning false, since lambdas own their inner logic variables and resolve captured outer bindings when called), while preserving the data-only error for truly unbound argument terms such as ['why', ['note', ['number/add', '?x', 1]]], and regenerate packages/core/src/logic/model.ts via bun run extract --changed so why composes cleanly with db/as-of, db/since, db/filter, and any suspended lambda."
- Holds when Lion is run: `affected-map-only` exists. "Second, add --only <files> to bun run affected --map (parseOnlyTargets and preserveCommit in packages/metrics/src/reach.ts plus --only wiring in packages/metrics/affected.ts) so newly added or edited tests update the reach map in seconds without falsifying the map commit"
- Holds when Lion is run: rule `affected-map-supports-only-filter` holds. "Second, add --only <files> to bun run affected --map (parseOnlyTargets and preserveCommit in packages/metrics/src/reach.ts plus --only wiring in packages/metrics/affected.ts) so newly added or edited tests update the reach map in seconds without falsifying the map commit"
- Holds when Lion is run: rule `grid-test-scales-timeout-under-cpu-load` holds. "and scale grid.test.ts's 300s timeout under high host CPU load via loadScaledTimeout."
- Holds when Lion is run: `turbo-docs-depends-on-build` exists. "Third, declare a docs task with dependsOn ["^build"] in turbo.json (removing stale ../../docs/lion-ui.js) and route root package.json's docs script through turbo run docs --filter=@lionlang/site-runtime so @lionlang/core is always fresh before generating docs."
- Holds when Lion is run: rule `docs-script-builds-dependencies-via-turbo` holds. "Third, declare a docs task with dependsOn ["^build"] in turbo.json (removing stale ../../docs/lion-ui.js) and route root package.json's docs script through turbo run docs --filter=@lionlang/site-runtime so @lionlang/core is always fresh before generating docs."

<a id="alexnot-tradeoff-adjusted-adoption"></a>

## alexnot-tradeoff-adjusted-adoption

Now: `agent-codelets-and-metrics-synthesis-libraries-outside-core`.

- 2026-12-02 `alexnot-tradeoff-adjusted-adoption`: `agent-codelets-and-metrics-synthesis-libraries-outside-core` over `core-induce-metered-eval-and-float-transcendentals`, `unbounded-automatic-networked-jev-codelets`: "Implement all five tradeoff-adjusted candidates outside `@lionlang/core` with zero core complexity added: (1) extend `packages/agent/src/harness.json` and `packages/agent/src/runtime.ts` with deterministic `codelet_fact` derivations (passed deterministically sorted into `AgentModelRequest`) and opt-in invariant-gated `codelet` reflex acts (`codelet_reflex`, `codelet_reflex_blocked`, `safe_pending_codelet_reflex`, `agent_phase` `'reflexing'`, `want_act` kind `'codelet'` strictly before `'infer'`), updating `AGENT_CONTRACT_REFINEMENT_PROGRAM` to prove the 5-phase harness refines `ready <-> busy`, plus exact held-out on/off counterfactual credit assignment in `packages/metrics/src/codelet-credit.ts`; (2) add Bongard/Popper failure-pruned relational separator synthesis emitting executable Lion `rule` ASTs plus `proof/prove` OOD divergence checking in `packages/metrics/src/bongard-induce.ts`; (3) add log-sum-exp stabilized approximate Bayesian posteriors with Dirichlet out-of-model dummy mass, output-equivalence pooling, and OOD abstention in `packages/metrics/src/bayesian-posterior.ts`; (4) add host-metered Levin-complexity island-model evolutionary search over Lion JSON ASTs using `ExecutionMeter` in `packages/metrics/src/evolution-search.ts`; and (5) add offline Stitch-style pure-unquoted AST library condensation gated by `analyze`/`lint` and behavioral equivalence in `packages/metrics/src/ast-condense.ts`." (`alexnot-adoption.json`)

<a id="alexnot-adoption"></a>

### Adopt tradeoff-adjusted AlexNot mechanisms across @lionlang/agent and @lionlang/metrics without bloating @lionlang/core

Recorded 2026-12-02 in `history/notes/alexnot-adoption.json`.

**Context.** The `alexnot` research run (`research/runs/alexnot/report.md`, commit `336c9e9`) weighed eight mechanisms from Case & Danger (2026) and nine independent precedents against six executable Lion probes. Lion already supports self-referential provenance-tracked KB trees with `db/as-of` Einstein-Test backtesting, `graph/shortestPath` idea-graph search, physical excision, zero-solver `proof/valid?`, and active symbolic OOD witness synthesis via `proof/prove`. Weighing Lion-side tradeoffs (core minimality, `exact-numbers` soundness, uncatchable `ResourceLimitError` sandbox limits, and rule-order independence) showed that five Stage 1 mechanisms are valuable when placed at the right architectural layer outside `@lionlang/core`: (1) Global Workspace deterministic pure-Lion codelets + opt-in `want_act` reflex codelets in `@lionlang/agent` with held-out on/off credit assignment; (2) Bongard/Popper relational rule induction as a standalone library in `@lionlang/metrics`; (3) userland approximate Bayesian posterior with Dirichlet out-of-model dummy and OOD abstention (deferring core `number/exp`/`number/log` pending an exact-precision/interval decision); (4) host-metered execution-guided island-model evolutionary search using Lion's existing `ExecutionMeter`; and (5) offline Stitch-style AST library condensation over pure unquoted Lion sub-expressions.

**Decision.** Implement all five tradeoff-adjusted candidates outside `@lionlang/core` with zero core complexity added: (1) extend `packages/agent/src/harness.json` and `packages/agent/src/runtime.ts` with deterministic `codelet_fact` derivations (passed deterministically sorted into `AgentModelRequest`) and opt-in invariant-gated `codelet` reflex acts (`codelet_reflex`, `codelet_reflex_blocked`, `safe_pending_codelet_reflex`, `agent_phase` `'reflexing'`, `want_act` kind `'codelet'` strictly before `'infer'`), updating `AGENT_CONTRACT_REFINEMENT_PROGRAM` to prove the 5-phase harness refines `ready <-> busy`, plus exact held-out on/off counterfactual credit assignment in `packages/metrics/src/codelet-credit.ts`; (2) add Bongard/Popper failure-pruned relational separator synthesis emitting executable Lion `rule` ASTs plus `proof/prove` OOD divergence checking in `packages/metrics/src/bongard-induce.ts`; (3) add log-sum-exp stabilized approximate Bayesian posteriors with Dirichlet out-of-model dummy mass, output-equivalence pooling, and OOD abstention in `packages/metrics/src/bayesian-posterior.ts`; (4) add host-metered Levin-complexity island-model evolutionary search over Lion JSON ASTs using `ExecutionMeter` in `packages/metrics/src/evolution-search.ts`; and (5) add offline Stitch-style pure-unquoted AST library condensation gated by `analyze`/`lint` and behavioral equivalence in `packages/metrics/src/ast-condense.ts`.

**Consequences.** `@lionlang/agent` gains context-triggered deterministic symbolic codelets and opt-in invariant-gated System-1/Jev reflexes while keeping its formal `proof/refines` contract and rule-order independence intact; `@lionlang/metrics` gains composable inductive rule synthesis, calibrated out-of-model Bayesian abstention, host-metered Levin evolutionary search, held-out codelet credit assignment, and Lion-safe AST condensation — all with zero `@lionlang/core` surface bloat, zero float-vs-exact-rational regressions, and zero sandbox-escape risk.

**Alternatives considered.**

- Add `induce`, metered `eval`, and floating-point `number/exp`/`number/log` directly into `@lionlang/core`. Injects heuristic search weights into Lion's exact core, risks breaking uncatchable `ResourceLimitError` monotonicity and rule-order independence if wall-clock/step counts leak into Datalog rules, and weakens the `exact-numbers` guarantee without an explicit precision/interval design decision.
- Fire networked Jev System-1 classifiers automatically on every agent turn outside `want_act`. Breaks `harness.json`'s pure-to-effectful reconciliation boundary, adds latency/cost/nondeterminism to every turn, and risks prompt pollution when System-1 classifiers hallucinate without invariant gates.

**What it asserts, checked.**

- Stated, not checked by running Lion: decided `alexnot-tradeoff-adjusted-adoption`: `agent-codelets-and-metrics-synthesis-libraries-outside-core`. "Implement all five tradeoff-adjusted candidates outside `@lionlang/core` with zero core complexity added: (1) extend `packages/agent/src/harness.json` and `packages/agent/src/runtime.ts` with deterministic `codelet_fact` derivations (passed deterministically sorted into `AgentModelRequest`) and opt-in invariant-gated `codelet` reflex acts (`codelet_reflex`, `codelet_reflex_blocked`, `safe_pending_codelet_reflex`, `agent_phase` `'reflexing'`, `want_act` kind `'codelet'` strictly before `'infer'`), updating `AGENT_CONTRACT_REFINEMENT_PROGRAM` to prove the 5-phase harness refines `ready <-> busy`, plus exact held-out on/off counterfactual credit assignment in `packages/metrics/src/codelet-credit.ts`; (2) add Bongard/Popper failure-pruned relational separator synthesis emitting executable Lion `rule` ASTs plus `proof/prove` OOD divergence checking in `packages/metrics/src/bongard-induce.ts`; (3) add log-sum-exp stabilized approximate Bayesian posteriors with Dirichlet out-of-model dummy mass, output-equivalence pooling, and OOD abstention in `packages/metrics/src/bayesian-posterior.ts`; (4) add host-metered Levin-complexity island-model evolutionary search over Lion JSON ASTs using `ExecutionMeter` in `packages/metrics/src/evolution-search.ts`; and (5) add offline Stitch-style pure-unquoted AST library condensation gated by `analyze`/`lint` and behavioral equivalence in `packages/metrics/src/ast-condense.ts`."
- Holds when Lion is run: `host-metered-island-evolution` exists. "add host-metered Levin-complexity island-model evolutionary search over Lion JSON ASTs using `ExecutionMeter` in `packages/metrics/src/evolution-search.ts`"
- Holds when Lion is run: rule `evolution-search-meters-at-host-boundary` holds. "add host-metered Levin-complexity island-model evolutionary search over Lion JSON ASTs using `ExecutionMeter` in `packages/metrics/src/evolution-search.ts`"
- Holds when Lion is run: `offline-ast-library-condensation` exists. "add offline Stitch-style pure-unquoted AST library condensation gated by `analyze`/`lint` and behavioral equivalence in `packages/metrics/src/ast-condense.ts`"
- Holds when Lion is run: rule `ast-condensation-skips-quoted-and-logic-forms` holds. "add offline Stitch-style pure-unquoted AST library condensation gated by `analyze`/`lint` and behavioral equivalence in `packages/metrics/src/ast-condense.ts`"
- Holds when Lion is run: `agent-global-workspace-codelets` exists. "extend `packages/agent/src/harness.json` and `packages/agent/src/runtime.ts` with deterministic `codelet_fact` derivations (passed deterministically sorted into `AgentModelRequest`) and opt-in invariant-gated `codelet` reflex acts (`codelet_reflex`, `codelet_reflex_blocked`, `safe_pending_codelet_reflex`, `agent_phase` `'reflexing'`, `want_act` kind `'codelet'` strictly before `'infer'`), updating `AGENT_CONTRACT_REFINEMENT_PROGRAM` to prove the 5-phase harness refines `ready <-> busy`"
- Holds when Lion is run: rule `agent-codelets-precede-infer-and-preserve-refinement` holds. "extend `packages/agent/src/harness.json` and `packages/agent/src/runtime.ts` with deterministic `codelet_fact` derivations (passed deterministically sorted into `AgentModelRequest`) and opt-in invariant-gated `codelet` reflex acts (`codelet_reflex`, `codelet_reflex_blocked`, `safe_pending_codelet_reflex`, `agent_phase` `'reflexing'`, `want_act` kind `'codelet'` strictly before `'infer'`), updating `AGENT_CONTRACT_REFINEMENT_PROGRAM` to prove the 5-phase harness refines `ready <-> busy`"
- Holds when Lion is run: `codelet-on-off-credit-assignment` exists. "plus exact held-out on/off counterfactual credit assignment in `packages/metrics/src/codelet-credit.ts`"
- Holds when Lion is run: rule `codelet-credit-tracks-heldout-lift` holds. "plus exact held-out on/off counterfactual credit assignment in `packages/metrics/src/codelet-credit.ts`"
- Holds when Lion is run: `bongard-rule-induction-library` exists. "add Bongard/Popper failure-pruned relational separator synthesis emitting executable Lion `rule` ASTs plus `proof/prove` OOD divergence checking in `packages/metrics/src/bongard-induce.ts`"
- Holds when Lion is run: rule `bongard-induction-lives-outside-core` holds. "add Bongard/Popper failure-pruned relational separator synthesis emitting executable Lion `rule` ASTs plus `proof/prove` OOD divergence checking in `packages/metrics/src/bongard-induce.ts`"
- Holds when Lion is run: `bayesian-posterior-abstain-library` exists. "add log-sum-exp stabilized approximate Bayesian posteriors with Dirichlet out-of-model dummy mass, output-equivalence pooling, and OOD abstention in `packages/metrics/src/bayesian-posterior.ts`"
- Holds when Lion is run: rule `bayesian-posterior-pools-outputs-and-abstains-ood` holds. "add log-sum-exp stabilized approximate Bayesian posteriors with Dirichlet out-of-model dummy mass, output-equivalence pooling, and OOD abstention in `packages/metrics/src/bayesian-posterior.ts`"
