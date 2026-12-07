from wrong_names import fisher_one_sided, missing_required, not_json, wrong_names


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


def test_the_commands_tools_hang_off_count_when_missing():
    trajectory = {"steps": [step("bash: line 1: zapier: command not found"), step("bash: line 1: pi: command not found")]}
    assert wrong_names(trajectory) == ["zapier", "pi"]


def test_refused_calls_count_each_missing_required_line():
    text = "find_files: missing required --info, --title\nget_rows: missing required --range\n\nCommand exited with code 2"
    assert missing_required({"steps": [step(text), step("missing required in prose does not count")]}) == 2


def test_pi_s_unknown_group_counts():
    text = 'unknown group "google_drive_find_multiple_files"\nGroups: tools, zapier'
    assert wrong_names({"steps": [step(text)]}) == ["google_drive_find_multiple_files"]


def test_refused_calls_count_each_flag_value_that_was_not_json():
    text = "find_files: --title expects JSON, got cash\nfind_files: --title expects JSON, got cash\n\nCommand exited with code 2"
    assert not_json({"steps": [step(text), step("it expects JSON, got nothing")]}) == 2
