import json
import threading
import uuid
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, field_validator

if __package__:
    from .llm_service import (
        LLMConfigurationError,
        LLMResponseError,
        LLMServiceBusyError,
        complete,
    )
    from .prompts import INTERVIEWER_PROMPT, REPORT_PROMPT
else:
    from llm_service import (
        LLMConfigurationError,
        LLMResponseError,
        LLMServiceBusyError,
        complete,
    )
    from prompts import INTERVIEWER_PROMPT, REPORT_PROMPT

MAX_QUESTIONS = 6
MAX_ANSWER_LENGTH = 10000
sessions = {}
sessions_lock = threading.Lock()

app = FastAPI(title="Interview Coach API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5500",
        "http://127.0.0.1:5500",
        "http://localhost:8000",
        "http://127.0.0.1:8000",
    ],
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


class APIError(Exception):
    def __init__(self, status_code, code, message):
        self.status_code = status_code
        self.code = code
        self.message = message


class StartRequest(BaseModel):
    topic: str
    difficulty: Literal["Easy", "Medium", "Hard"]

    @field_validator("topic")
    @classmethod
    def validate_topic(cls, topic):
        topic = topic.strip()
        if not 1 <= len(topic) <= 80:
            raise ValueError("Topic must be between 1 and 80 characters.")
        return topic


class AnswerRequest(BaseModel):
    session_id: str
    answer: str

    @field_validator("answer")
    @classmethod
    def validate_answer(cls, answer):
        answer = answer.strip()
        if not answer:
            raise ValueError("Enter an answer before sending it.")
        if len(answer) > MAX_ANSWER_LENGTH:
            raise ValueError("Answers must be 10,000 characters or fewer.")
        return answer


class ReportRequest(BaseModel):
    session_id: str


@app.exception_handler(APIError)
async def handle_api_error(_request: Request, error: APIError):
    return JSONResponse(
        status_code=error.status_code,
        content={"error": {"code": error.code, "message": error.message}},
    )


@app.exception_handler(RequestValidationError)
async def handle_validation_error(_request: Request, error: RequestValidationError):
    locations = {tuple(issue["loc"]) for issue in error.errors()}
    if any("topic" in location for location in locations):
        message = "Enter a topic between 1 and 80 characters."
    elif any("difficulty" in location for location in locations):
        message = "Choose Easy, Medium, or Hard for the difficulty."
    elif any("answer" in location for location in locations):
        message = "Enter an answer of 1 to 10,000 characters."
    else:
        message = "The request is incomplete or invalid. Check the fields and try again."
    return JSONResponse(
        status_code=422,
        content={"error": {"code": "invalid_request", "message": message}},
    )


def _call_llm(messages):
    try:
        return complete(messages)
    except LLMConfigurationError as error:
        raise APIError(503, "llm_not_configured", str(error)) from error
    except LLMServiceBusyError as error:
        raise APIError(
            503,
            "llm_unavailable",
            "The AI service is busy right now. Please try again in a moment.",
        ) from error
    except LLMResponseError as error:
        raise APIError(
            502,
            "llm_error",
            "The AI service returned an unusable response. Please try again.",
        ) from error


def _get_session(session_id):
    session = sessions.get(session_id)
    if session is None:
        raise APIError(
            404,
            "session_not_found",
            "This interview session is no longer available. Start a new interview.",
        )
    return session


def _parse_answer_turn(content):
    try:
        turn = json.loads(content)
    except (json.JSONDecodeError, TypeError) as error:
        raise APIError(
            502,
            "invalid_interviewer_reply",
            "The interviewer returned an invalid reply. Your answer was not saved; please try again.",
        ) from error

    if not isinstance(turn, dict):
        raise APIError(
            502,
            "invalid_interviewer_reply",
            "The interviewer returned an invalid reply. Your answer was not saved; please try again.",
        )
    feedback = turn.get("feedback")
    next_question = turn.get("next_question")
    finished = turn.get("finished")
    if (
        not isinstance(feedback, str)
        or not feedback.strip()
        or not isinstance(finished, bool)
        or (next_question is not None and not isinstance(next_question, str))
    ):
        raise APIError(
            502,
            "invalid_interviewer_reply",
            "The interviewer returned an invalid reply. Your answer was not saved; please try again.",
        )
    if not finished and (not next_question or not next_question.strip()):
        raise APIError(
            502,
            "invalid_interviewer_reply",
            "The interviewer returned an invalid reply. Your answer was not saved; please try again.",
        )
    return {
        "feedback": feedback.strip(),
        "next_question": next_question.strip() if next_question else None,
        "finished": finished,
    }


def _parse_report(content):
    try:
        result = json.loads(content)
    except (json.JSONDecodeError, TypeError) as error:
        raise APIError(
            502,
            "invalid_report",
            "We couldn’t create a report because the AI returned invalid JSON. Your interview is saved; please try again.",
        ) from error

    if not isinstance(result, dict):
        result = {}
    score = result.get("score")
    verdict = result.get("verdict")
    title = result.get("title")
    summary = result.get("summary")
    list_fields = ("strengths", "improvements", "topics")
    valid_lists = all(
        isinstance(result.get(field), list)
        and all(isinstance(item, str) and item.strip() for item in result[field])
        for field in list_fields
    )
    if (
        isinstance(score, bool)
        or not isinstance(score, int)
        or not 0 <= score <= 100
        or not isinstance(verdict, str)
        or verdict.strip().upper() not in ("PASS", "FAIL")
        or not isinstance(title, str)
        or not title.strip()
        or not isinstance(summary, str)
        or not summary.strip()
        or not valid_lists
    ):
        raise APIError(
            502,
            "invalid_report",
            "We couldn’t create a report because the AI returned an invalid report. Your interview is saved; please try again.",
        )

    return {
        "score": score,
        "verdict": verdict.strip().upper(),
        "title": title.strip(),
        "summary": summary.strip(),
        "strengths": [item.strip() for item in result["strengths"]],
        "improvements": [item.strip() for item in result["improvements"]],
        "topics": [item.strip() for item in result["topics"]],
    }


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.post("/api/start")
def start_interview(request: StartRequest):
    system_prompt = INTERVIEWER_PROMPT.format(
        topic=json.dumps(request.topic, ensure_ascii=False),
        difficulty=request.difficulty,
    )
    messages = [{"role": "system", "content": system_prompt}]
    question = _call_llm(messages).strip()
    if not question or len(question) > 4000:
        raise APIError(
            502,
            "invalid_interviewer_reply",
            "The interviewer could not provide a usable first question. Please try again.",
        )

    session_id = str(uuid.uuid4())
    messages.append({"role": "assistant", "content": question})
    with sessions_lock:
        sessions[session_id] = {
            "topic": request.topic,
            "difficulty": request.difficulty,
            "question_count": 1,
            "messages": messages,
            "processing": False,
            "report_processing": False,
            "report": None,
        }
    return {
        "session_id": session_id,
        "question": question,
        "question_number": 1,
        "max_questions": MAX_QUESTIONS,
    }


@app.post("/api/answer")
def answer_interview(request: AnswerRequest):
    with sessions_lock:
        session = _get_session(request.session_id)
        if session["processing"]:
            raise APIError(409, "answer_pending", "Your previous answer is still being processed.")
        if session.get("finished"):
            raise APIError(409, "interview_finished", "This interview is already complete.")
        session["processing"] = True
        messages = session["messages"] + [{"role": "user", "content": request.answer}]
        question_count = session["question_count"]

    prompt = (
        f"The candidate has answered question {question_count} of {MAX_QUESTIONS}. "
        "Give brief feedback, then either ask one next question or finish."
    )
    messages[0] = {
        **messages[0],
        "content": f"{messages[0]['content']}\n\n{prompt}",
    }
    try:
        raw_reply = _call_llm(messages)
        turn = _parse_answer_turn(raw_reply)
        finished = turn["finished"] or question_count >= MAX_QUESTIONS
        next_question = None if finished else turn["next_question"]
        if next_question and len(next_question) > 4000:
            raise APIError(
                502,
                "invalid_interviewer_reply",
                "The interviewer returned an invalid reply. Your answer was not saved; please try again.",
            )
        with sessions_lock:
            session = _get_session(request.session_id)
            session["messages"] = session["messages"] + [
                {"role": "user", "content": request.answer},
                {"role": "assistant", "content": raw_reply},
            ]
            if next_question:
                session["question_count"] += 1
            session["finished"] = finished
            session["processing"] = False
            question_number = session["question_count"]
        return {
            "feedback": turn["feedback"],
            "next_question": next_question,
            "finished": finished,
            "question_number": question_number,
            "max_questions": MAX_QUESTIONS,
        }
    finally:
        with sessions_lock:
            session = sessions.get(request.session_id)
            if session is not None:
                session["processing"] = False


@app.post("/api/report")
def interview_report(request: ReportRequest):
    with sessions_lock:
        session = _get_session(request.session_id)
        if not session.get("finished"):
            raise APIError(
                409,
                "interview_incomplete",
                "Finish the interview before requesting your report.",
            )
        if session["report"] is not None:
            return session["report"]
        if session["report_processing"]:
            raise APIError(409, "report_pending", "Your report is already being prepared.")
        session["report_processing"] = True
        messages = [
            {
                "role": "system",
                "content": REPORT_PROMPT.format(
                    topic=json.dumps(session["topic"], ensure_ascii=False),
                    difficulty=session["difficulty"],
                ),
            },
            *session["messages"],
        ]

    try:
        result = _parse_report(_call_llm(messages))
        with sessions_lock:
            session = _get_session(request.session_id)
            session["report"] = result
            session["report_processing"] = False
        return result
    finally:
        with sessions_lock:
            session = sessions.get(request.session_id)
            if session is not None:
                session["report_processing"] = False


app.mount(
    "/",
    StaticFiles(directory=Path(__file__).resolve().parent.parent / "frontend", html=True),
    name="frontend",
)
