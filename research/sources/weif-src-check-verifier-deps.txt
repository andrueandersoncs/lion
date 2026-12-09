#!/usr/bin/env python3
"""Keep mathematical verification independent of solver and host packages."""

import json
from pathlib import Path
import subprocess


def main() -> None:
    root = Path(__file__).resolve().parents[1]
    metadata = json.loads(
        subprocess.check_output(
            ["cargo", "metadata", "--format-version", "1", "--locked"], cwd=root
        )
    )
    packages = {package["id"]: package for package in metadata["packages"]}
    nodes = {node["id"]: node for node in metadata["resolve"]["nodes"]}
    def sole(name: str) -> dict:
        matches = [p for p in packages.values() if p["name"] == name]
        if len(matches) != 1:
            raise SystemExit(f"expected exactly one {name} package")
        return matches[0]

    def direct_dependencies(package: dict) -> set[str]:
        return {dep["name"] for dep in package["dependencies"] if dep["kind"] is None}

    approved = {"serde", "serde_json", "sha2", "thiserror"}
    contract = sole("ergodis-contract")
    verifier = sole("ergodis-verify")
    verifier_id = verifier["id"]
    if direct_dependencies(contract) != approved:
        raise SystemExit("contract dependencies changed: review its trusted boundary")
    if direct_dependencies(verifier) != approved | {"ergodis-contract"}:
        raise SystemExit("verifier dependencies changed: review its trusted boundary")

    reachable = set()
    pending = [verifier_id]
    while pending:
        package_id = pending.pop()
        if package_id in reachable:
            continue
        reachable.add(package_id)
        for dependency in nodes[package_id]["deps"]:
            if any(kind["kind"] in (None, "build") for kind in dependency["dep_kinds"]):
                pending.append(dependency["pkg"])

    workspace_dependencies = reachable.intersection(metadata["workspace_members"])
    if workspace_dependencies != {verifier_id, contract["id"]}:
        raise SystemExit("verifier depends on another workspace package")
    forbidden = {
        "ergodis", "ergodis-runtime", "ergodis-session", "ergodis-host-native", "ergodis-private",
        "rayon", "tokio", "wasm-bindgen",
    }
    if forbidden.intersection(packages[item]["name"] for item in reachable):
        raise SystemExit("solver, host or scheduling dependency leaked into verifier")
    print(
        "verifier dependency boundary passed: the contract and four approved "
        f"external direct dependencies; {len(reachable)} packages in "
        "normal/build closure; no solver or host package"
    )


if __name__ == "__main__":
    main()
