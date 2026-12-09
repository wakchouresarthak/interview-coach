import json

import pytest
from fastapi.testclient import TestClient

from backend import main
from backend.llm_service import LLMServiceBusyError


@pytest.fixture
def client():
    with main.sessions_lock:
        main.sessions.clear()
    return TestClient(main.app)


def test_health_endpoint(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_start_validates_topic_and_returns_first_question(client, monkeypatch):
    monkeypatch.setattr(main, "complete", lambda _messages: "How would you find a duplicate?")

    invalid = client.post("/api/start", json={"topic": "  ", "difficulty": "Medium"})
    assert invalid.status_code == 422
    assert invalid.json()["error"]["message"] == "Enter a topic between 1 and 80 characters."

    response = client.post(
        "/api/start",
        json={"topic": "  Arrays  ", "difficulty": "Medium"},
    )
    assert response.status_code == 200
    assert response.json()["question"] == "How would you find a duplicate?"
    assert response.json()["max_questions"] == 6
    assert response.json()["session_id"] in main.sessions


def test_busy_llm_service_returns_a_clear_error(client, monkeypatch):
    def service_busy(_messages):
        raise LLMServiceBusyError("provider details stay server-side")

    monkeypatch.setattr(main, "complete", service_busy)
    response = client.post(
        "/api/start",
        json={"topic": "Arrays", "difficulty": "Medium"},
    )
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "llm_unavailable"
    assert "busy right now" in response.json()["error"]["message"]
    assert "provider details" not in response.text


def test_server_finishes_after_six_questions_even_if_model_does_not(client, monkeypatch):
    def never_finish(_messages):
        return json.dumps({
            "feedback": "Good reasoning.",
            "next_question": "What would you change?",
            "finished": False,
        })

    monkeypatch.setattr(main, "complete", never_finish)
    started = client.post("/api/start", json={"topic": "Arrays", "difficulty": "Easy"}).json()
    session_id = started["session_id"]

    for question_number in range(1, 7):
        response = client.post(
            "/api/answer",
            json={"session_id": session_id, "answer": f"Answer {question_number}"},
        )
        assert response.status_code == 200
        assert response.json()["finished"] is (question_number == 6)
        expected_question_number = question_number if question_number == 6 else question_number + 1
        assert response.json()["question_number"] == expected_question_number

    repeated = client.post(
        "/api/answer",
        json={"session_id": session_id, "answer": "One more"},
    )
    assert repeated.status_code == 409


def test_invalid_interviewer_reply_does_not_save_answer(client, monkeypatch):
    monkeypatch.setattr(main, "complete", lambda _messages: "First question?")
    started = client.post("/api/start", json={"topic": "Arrays", "difficulty": "Easy"}).json()
    session_id = started["session_id"]
    monkeypatch.setattr(main, "complete", lambda _messages: "not JSON")

    response = client.post(
        "/api/answer",
        json={"session_id": session_id, "answer": "My answer"},
    )
    assert response.status_code == 502
    assert response.json()["error"]["code"] == "invalid_interviewer_reply"
    assert len(main.sessions[session_id]["messages"]) == 2
    assert main.sessions[session_id]["processing"] is False


def test_report_rejects_invalid_json_and_returns_a_valid_report_on_retry(client, monkeypatch):
    calls = iter([
        "What's your approach?",
        json.dumps({"feedback": "Good.", "next_question": None, "finished": True}),
        "{not json",
        json.dumps({
            "score": 82,
            "verdict": "PASS",
            "title": "Strong fundamentals",
            "summary": "Clear reasoning.",
            "strengths": ["Good complexity analysis."],
            "improvements": ["Discuss edge cases."],
            "topics": ["Arrays"],
        }),
    ])
    monkeypatch.setattr(main, "complete", lambda _messages: next(calls))
    started = client.post("/api/start", json={"topic": "Arrays", "difficulty": "Medium"}).json()
    session_id = started["session_id"]
    completed = client.post("/api/answer", json={"session_id": session_id, "answer": "Use a set."})
    assert completed.status_code == 200
    assert completed.json()["finished"] is True
    extra_answer = client.post("/api/answer", json={"session_id": session_id, "answer": "One more"})
    assert extra_answer.status_code == 409

    invalid_report = client.post("/api/report", json={"session_id": session_id})
    assert invalid_report.status_code == 502
    assert "invalid JSON" in invalid_report.json()["error"]["message"]

    valid_report = client.post("/api/report", json={"session_id": session_id})
    assert valid_report.status_code == 200
    assert valid_report.json()["score"] == 82
    assert valid_report.json()["verdict"] == "PASS"
    assert all(key in valid_report.json() for key in ("strengths", "improvements", "topics"))


def test_missing_session_after_restart_returns_clear_error(client):
    response = client.post(
        "/api/answer",
        json={"session_id": "not-in-memory", "answer": "My answer"},
    )
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "session_not_found"
