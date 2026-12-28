"""Check actual host-reported quality evidence against the disposable SQLite journal."""
import json
import sqlite3


def verify_run(data, workspace, request, profile_digest, *, current=False, fresh=False):
    assert data["runId"] == request["runId"] and data["status"] == "completed"
    if current:
        assert data["validity"] == "current"
    if fresh:
        assert data["replayed"] is False
    result = data["result"]
    assert result["profileDigest"] == profile_digest
    assert result["inspectionOperationId"] == request["runId"]
    assert result["editorRevision"] == request["editorRevision"] and result["bibleRevision"] == request["bibleRevision"]
    assert result["report"]["outcome"] == "passed" and result["resources"] and result["inputDigest"]
    assert result["inspection"]["engineVersion"].startswith("5.9.0-")
    mesh, = result["inspection"]["meshReports"]
    criteria = {item["metric"]: item for item in result["profile"]["criteria"]}
    assert mesh["triangles"] == criteria["mesh.triangles"]["expected"]
    bounds = criteria["mesh.bounds"]
    assert all(abs(a - b) <= bounds["tolerance"] for edge in ("min", "max")
               for a, b in zip(mesh["bounds"][edge], bounds["expected"][edge]))
    assert result["assetEvidence"][0]["recordDigest"] == result["profile"]["target"]["asset"]["recordDigest"]
    assert all(item["outcome"] == "passed" for item in result["report"]["results"] if item["required"])
    # Both hosts must return the exact persisted run/fingerprint, not just a
    # matching summary. The fixture database is opened read-only.
    database = workspace / ".aaa-builder/memory.sqlite"
    with sqlite3.connect(database.as_uri() + "?mode=ro", uri=True) as db:
        row = db.execute("SELECT result,digest FROM quality_runs WHERE id=?", (request["runId"],)).fetchone()
    assert row and json.loads(row[0]) == result and row[1] == data["runDigest"]
    return data["runDigest"]
