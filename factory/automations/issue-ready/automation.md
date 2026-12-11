---
displayName: Lion Factory-Ready Issue Intake
triggers:
  - provider: github
    event: issue_labeled
    filter:
      repos:
        - andrueandersoncs/lion
      labels:
        in:
          - factory-ready
---
Pick up the labeled GitHub issue, run triage against `factory/intent/intent-db.json`,
and route the task through the Lion software factory blueprint.
