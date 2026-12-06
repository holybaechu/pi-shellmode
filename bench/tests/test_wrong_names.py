from wrong_names import fisher_one_sided, wrong_names


def step(text: str) -> dict:
    return {"observation": {"results": [{"content": text}]}}


def test_unknown_tools_and_missing_tool_shaped_commands_count():
    trajectory = {"steps": [step('unknown tool "mcp__zapier". Run tool --list'),
                            step("bash: line 1: google_drive_find_multiple_files: command not found"),
                            step("bash: line 1: jq: command not found")]}
    assert wrong_names(trajectory) == ["mcp__zapier", "google_drive_find_multiple_files"]


def test_powershell_wording_counts_too():
    text = "salesforce_query: The term 'salesforce_query' is not recognized as a name of a cmdlet"
    assert wrong_names({"steps": [step(text)]}) == ["salesforce_query"]


def test_fisher_is_the_chance_of_this_few_candidate_hits():
    assert abs(fisher_one_sided(0, 2, 2, 2) - 1 / 6) < 1e-12
    assert fisher_one_sided(2, 2, 0, 2) == 1.0
