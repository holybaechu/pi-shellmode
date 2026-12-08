import pytest

from dry import missing_tools


@pytest.mark.parametrize("probe, missing", [
    ("PATH=/usr/bin\nPython 3.12.3\njq-1.7\n", []),
    ("Python 3.12.3\nbash: jq: command not found\n", ["jq"]),
    # An env line naming a version, or the command echoed back, is not the tool answering.
    ("PYTHON_VERSION=3.12.3\n$ python3 --version\nbash: python3: command not found\njq-1.7.1\n", ["python3"]),
    ("Python 3.12 is not installed\njq-1: command not found\n", ["python3", "jq"]),
    ("Python 3.11.2\r\njq-1.6-1-a5b5cbe\r\n", []),
    ("", ["python3", "jq"]),
])
def test_missing_tools_reads_each_tools_version_line(probe, missing):
    assert missing_tools(probe) == missing
