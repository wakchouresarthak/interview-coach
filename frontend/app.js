"use strict";

const USE_MOCK = false;
const API_BASE_URL = "http://127.0.0.1:8000";
const MAX_QUESTIONS = 6;
const MOCK_MAX_QUESTIONS = 3;

const mockQuestions = [
  "You’re given an array of integers and a target. How would you find two numbers that add up to the target? Talk me through your approach and its time complexity.",
  "Suppose your solution checks every possible pair of numbers. What would its time complexity be, and how could you improve it?",
  "How would you make sure your solution never matches an element with itself? Could you walk through your approach with [3, 3] and a target of 6?"
];

const mockFeedback = [
  "Good start. You found the complement lookup and gave the right complexity. Let’s compare that with a straightforward approach.",
  "Exactly: checking every pair takes O(n²). A hash set can bring the lookup down to O(n) time, using O(n) extra space.",
  "Good catch. Adding each value only after checking its complement prevents reusing the same index, while still finding the pair in [3, 3]."
];

const mockReport = {
  score: 82,
  verdict: "PASS",
  title: "Strong fundamentals",
  summary: "You explained your thinking clearly and chose efficient approaches. A little more attention to edge cases will make your answers even stronger.",
  strengths: [
    "Clear problem-solving. You explained your approach before jumping into details.",
    "Good complexity analysis. You correctly identified O(n) time and space for the two-sum approach.",
    "Strong fundamentals. Your use of a hash set showed a solid grasp of efficient lookups."
  ],
  improvements: [
    "Call out edge cases. Mention duplicate values, empty input, and whether an element can be reused.",
    "State assumptions. Clarify if the input is sorted or if more than one valid pair may exist."
  ],
  topics: ["Hash maps & sets", "Array edge cases", "Two-pointer patterns"]
};

const app = document.querySelector("#app");
const errorBanner = document.querySelector("#error-banner");
const headerAction = document.querySelector("#header-action");

const state = {
  screen: "setup",
  topic: "",
  difficulty: "Medium",
  questionIndex: 0,
  maxQuestions: USE_MOCK ? MOCK_MAX_QUESTIONS : MAX_QUESTIONS,
  sessionId: null,
  waiting: false,
  draft: "",
  messages: []
};

function element(tagName, className, text) {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setError(message) {
  errorBanner.textContent = message;
  errorBanner.hidden = false;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function clearError() {
  errorBanner.textContent = "";
  errorBanner.hidden = true;
}

async function apiRequest(path, payload) {
  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
  } catch {
    throw new Error("Couldn’t reach the interview server. Make sure the backend is running, then try again.");
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("The server returned an unreadable response. Please try again.");
  }
  if (!response.ok) {
    const apiError = result && result.error;
    const message = apiError && typeof apiError === "object" ? apiError.message : apiError;
    throw new Error(typeof message === "string" ? message : "The request failed. Please try again.");
  }
  return result;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

function setHeaderAction(label, action) {
  headerAction.textContent = label;
  headerAction.hidden = !label;
  headerAction.onclick = action || null;
}

function makePage(className) {
  const page = element("main", `page ${className}`);
  return page;
}

function renderSetup() {
  state.screen = "setup";
  setHeaderAction("", null);

  const page = makePage("page-narrow");
  page.append(
    element("div", "eyebrow", "YOUR NEXT PRACTICE SESSION"),
    element("h1", "", "Get interview-ready, one question at a time."),
    element("p", "intro", "Choose what you’d like to work on. Your interviewer will tailor the questions to you.")
  );

  const card = element("section", "card setup-card");
  card.setAttribute("aria-labelledby", "setup-heading");
  const heading = element("div", "card-heading");
  const headingCopy = element("div");
  headingCopy.append(
    element("div", "step-label", "01 · SET UP"),
    element("h2", "", "Make it yours")
  );
  heading.append(headingCopy, element("span", "time-estimate", "About 5 min"));

  const form = element("form");
  const topicLabel = element("label", "", "What would you like to practise?");
  topicLabel.htmlFor = "topic";
  const topicInput = element("input");
  topicInput.id = "topic";
  topicInput.name = "topic";
  topicInput.type = "text";
  topicInput.maxLength = 80;
  topicInput.value = state.topic || "Data structures and algorithms";
  topicInput.required = true;
  const hint = element("p", "field-hint", "A subject, skill, or role — up to 80 characters.");

  const fieldset = element("fieldset");
  fieldset.append(element("legend", "", "Choose a difficulty"));
  const options = element("div", "difficulty-options");
  ["Easy", "Medium", "Hard"].forEach((difficulty) => {
    const option = element("label", `difficulty-option${difficulty === state.difficulty ? " selected" : ""}`);
    const radio = element("input");
    radio.type = "radio";
    radio.name = "difficulty";
    radio.value = difficulty;
    radio.checked = difficulty === state.difficulty;
    const copy = element("span", "difficulty-copy");
    const descriptions = { Easy: "Warm up", Medium: "Just right", Hard: "Stretch yourself" };
    copy.append(element("strong", "", difficulty), element("small", "", descriptions[difficulty]));
    option.append(radio, copy);
    if (radio.checked) option.append(element("span", "selected-mark", "✓"));
    options.append(option);
  });
  options.addEventListener("change", (event) => {
    if (event.target.name !== "difficulty") return;
    options.querySelectorAll(".difficulty-option").forEach((option) => {
      option.classList.toggle("selected", option.querySelector("input").checked);
      const oldMark = option.querySelector(".selected-mark");
      if (oldMark) oldMark.remove();
      if (option.querySelector("input").checked) option.append(element("span", "selected-mark", "✓"));
    });
  });
  fieldset.append(options);

  const startButton = element("button", "button button-primary button-full");
  startButton.type = "submit";
  startButton.append(document.createTextNode("Start interview "), element("span", "", "→"));
  form.append(topicLabel, topicInput, hint, fieldset, startButton);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearError();
    const topic = topicInput.value.trim();
    if (topic.length < 1 || topic.length > 80) {
      setError("Enter a topic between 1 and 80 characters.");
      topicInput.focus();
      return;
    }
    const selectedDifficulty = form.querySelector('input[name="difficulty"]:checked');
    if (!selectedDifficulty) {
      setError("Choose an interview difficulty to continue.");
      return;
    }
    state.topic = topic;
    state.difficulty = selectedDifficulty.value;
    startButton.disabled = true;
    startButton.replaceChildren(document.createTextNode("Starting interview…"));
    try {
      const start = USE_MOCK
        ? {
            session_id: null,
            question: mockQuestions[0],
            question_number: 1,
            max_questions: MOCK_MAX_QUESTIONS
          }
        : await apiRequest("/api/start", { topic, difficulty: state.difficulty });
      if (
        !start
        || typeof start !== "object"
        || typeof start.question !== "string"
        || !start.question.trim()
        || !Number.isInteger(start.question_number)
        || !Number.isInteger(start.max_questions)
        || start.question_number < 1
        || start.max_questions < start.question_number
        || start.max_questions > MAX_QUESTIONS
        || (!USE_MOCK && typeof start.session_id !== "string")
      ) {
        throw new Error("The server returned an invalid interview setup. Please try again.");
      }
      state.sessionId = start.session_id;
      state.questionIndex = start.question_number - 1;
      state.maxQuestions = start.max_questions;
      state.waiting = false;
      state.draft = "";
      state.messages = [{ type: "interviewer", text: start.question }];
      renderInterview();
    } catch (error) {
      startButton.disabled = false;
      startButton.replaceChildren(document.createTextNode("Start interview "), element("span", "", "→"));
      setError(errorMessage(error));
    }
  });

  card.append(heading, form);
  page.append(
    card,
    element("p", "reassurance", "✦  No pressure. You’ll get thoughtful feedback after you finish.")
  );
  app.replaceChildren(page);
}

function addMessage(conversation, type, text) {
  if (type === "feedback") {
    conversation.append(element("div", "feedback-message", text));
    return;
  }

  const message = element("article", `message ${type === "candidate" ? "candidate-message" : "interviewer-message"}`);
  const avatar = element(
    "div",
    `avatar ${type === "candidate" ? "candidate-avatar" : "interviewer-avatar"}`,
    type === "candidate" ? "Y" : "IC"
  );
  avatar.setAttribute("aria-hidden", "true");

  const body = element("div", "message-body");
  body.append(element("div", "speaker", type === "candidate" ? "You" : "Your interviewer"));
  const bubble = element("div", "bubble", text);
  body.append(bubble);
  if (type === "candidate") message.append(body, avatar);
  else message.append(avatar, body);
  conversation.append(message);
}

function renderInterview() {
  state.screen = "interview";
  setHeaderAction("End session", () => {
    clearError();
    state.topic = "";
    state.difficulty = "Medium";
    renderSetup();
  });

  const page = makePage("page-chat");
  const topline = element("div", "interview-topline");
  const titleGroup = element("div");
  titleGroup.append(element("div", "step-label", "YOUR SESSION"), element("h1", "", state.topic));
  topline.append(titleGroup, element("span", "difficulty-pill", state.difficulty));

  const card = element("section", "card chat-card");
  card.setAttribute("aria-label", "Interview conversation");
  const progressArea = element("div", "progress-area");
  const progressLabel = element("div", "progress-label");
  progressLabel.append(
    element("span", "", `QUESTION ${state.questionIndex + 1} OF ${state.maxQuestions}`),
    element("span", "", `${state.maxQuestions - state.questionIndex} questions to go`)
  );
  const track = element("div", "progress-track");
  track.setAttribute("role", "img");
  track.setAttribute("aria-label", `Question ${state.questionIndex + 1} of ${state.maxQuestions}`);
  const trackFill = element("span");
  trackFill.style.width = `${((state.questionIndex + 1) / state.maxQuestions) * 100}%`;
  track.append(trackFill);
  progressArea.append(progressLabel, track);

  const conversation = element("div", "conversation");
  state.messages.forEach((message) => addMessage(conversation, message.type, message.text));
  if (state.waiting) {
    const pending = element("p", "waiting-note", "Your interviewer is thinking…");
    pending.setAttribute("role", "status");
    conversation.append(pending);
  }

  const form = element("form", "answer-form");
  const label = element("label", "sr-only", "Your answer");
  label.htmlFor = "answer";
  const textarea = element("textarea");
  textarea.id = "answer";
  textarea.rows = 2;
  textarea.placeholder = "Type your answer here…";
  textarea.value = state.draft;
  textarea.required = true;
  textarea.disabled = state.waiting;
  const actions = element("div", "answer-actions");
  actions.append(element("span", "", "Take your time — your answer is private."));
  const sendButton = element("button", "button button-primary");
  sendButton.type = "submit";
  sendButton.disabled = state.waiting;
  sendButton.append(document.createTextNode(state.waiting ? "Waiting…" : "Send answer "), element("span", "", "↑"));
  actions.append(sendButton);
  form.append(label, textarea, actions);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (state.waiting) return;
    const answer = textarea.value.trim();
    if (!answer) {
      setError("Type an answer before sending it.");
      textarea.focus();
      return;
    }
    clearError();
    state.draft = answer;
    state.messages.push({ type: "candidate", text: answer });
    state.waiting = true;
    renderInterview();
    if (USE_MOCK) requestMockReply(state.questionIndex);
    else requestAnswer(answer);
  });

  card.append(progressArea, conversation, form);
  page.append(topline, card);
  app.replaceChildren(page);
}

async function requestAnswer(answer) {
  try {
    const result = await apiRequest("/api/answer", {
      session_id: state.sessionId,
      answer
    });
    if (
      !result
      || typeof result !== "object"
      || typeof result.feedback !== "string"
      || !result.feedback.trim()
      || typeof result.finished !== "boolean"
      || !Number.isInteger(result.question_number)
      || result.question_number < 1
      || result.question_number > state.maxQuestions
      || (!result.finished && (typeof result.next_question !== "string" || !result.next_question.trim()))
    ) {
      throw new Error("The server returned an invalid interview reply. Please try again.");
    }

    state.waiting = false;
    state.draft = "";
    state.messages.push({ type: "feedback", text: result.feedback });
    state.questionIndex = result.question_number - 1;
    if (result.finished) {
      renderFinished();
      return;
    }
    state.messages.push({ type: "interviewer", text: result.next_question });
    renderInterview();
  } catch (error) {
    state.waiting = false;
    const lastMessage = state.messages[state.messages.length - 1];
    if (lastMessage && lastMessage.type === "candidate") state.messages.pop();
    renderInterview();
    setError(errorMessage(error));
  }
}

function requestMockReply(questionIndex) {
  if (!USE_MOCK) {
    state.waiting = false;
    setError("The interview service is not connected yet. Please try again later.");
    renderInterview();
    return;
  }

  window.setTimeout(() => {
    try {
      state.messages.push({ type: "feedback", text: mockFeedback[questionIndex] });
      if (questionIndex + 1 === MOCK_MAX_QUESTIONS) {
        state.waiting = false;
        renderFinished();
        return;
      }
      state.questionIndex += 1;
      state.messages.push({ type: "interviewer", text: mockQuestions[state.questionIndex] });
      state.waiting = false;
      renderInterview();
    } catch (error) {
      state.waiting = false;
      renderInterview();
      setError("We couldn’t finish that reply. Please send your answer again.");
      console.error("Mock reply failed:", error);
    }
  }, 650);
}

function renderFinished() {
  state.screen = "finished";
  setHeaderAction("New practice", () => {
    clearError();
    state.topic = "";
    state.difficulty = "Medium";
    renderSetup();
  });

  const page = makePage("page-narrow finished-page");
  page.append(
    element("div", "eyebrow", "SESSION COMPLETE"),
    element("h1", "", "Interview complete."),
    element("p", "intro", "Your practice session is complete. Take a moment to review your feedback.")
  );
  const card = element("section", "card finished-card");
  const icon = element("div", "finished-icon", "✓");
  icon.setAttribute("aria-hidden", "true");
  card.append(
    icon,
    element("h2", "", "Nice work showing up."),
    element("p", "", `You finished ${state.questionIndex + 1} questions on ${state.topic}. Your report is ready.`)
  );
  const button = element("button", "button button-primary button-full");
  button.type = "button";
  button.append(document.createTextNode("See your report "), element("span", "", "→"));
  button.addEventListener("click", () => {
    clearError();
    requestReport(button);
  });
  page.append(card, button);
  app.replaceChildren(page);
}

async function requestReport(button) {
  button.disabled = true;
  button.textContent = "Preparing your report…";
  try {
    const result = USE_MOCK ? mockReport : await apiRequest("/api/report", { session_id: state.sessionId });
    if (!result || typeof result !== "object") {
      throw new Error("The server returned an invalid report. Please try again.");
    }
    const listsAreValid = ["strengths", "improvements", "topics"].every(
      (key) => Array.isArray(result[key]) && result[key].every((item) => typeof item === "string")
    );
    if (
      !Number.isInteger(result.score)
      || result.score < 0
      || result.score > 100
      || !["PASS", "FAIL"].includes(result.verdict)
      || typeof result.title !== "string"
      || typeof result.summary !== "string"
      || !listsAreValid
    ) {
      throw new Error("The server returned an invalid report. Please try again.");
    }
    renderReport(result);
  } catch (error) {
    button.disabled = false;
    button.replaceChildren(document.createTextNode("See your report "), element("span", "", "→"));
    setError(errorMessage(error));
  }
}

function addListItems(list, items) {
  items.forEach((text) => list.append(element("li", "", text)));
}

function renderReport(reportData) {
  state.screen = "report";
  setHeaderAction("New practice", () => {
    clearError();
    state.topic = "";
    state.difficulty = "Medium";
    renderSetup();
  });

  const page = makePage("page-narrow report-page");
  page.append(
    element("div", "eyebrow", "SESSION COMPLETE"),
    element("h1", "", "You showed up. That’s progress."),
    element("p", "intro", `Here’s a snapshot of your ${state.topic} practice.`)
  );

  const scoreCard = element("section", "card score-card");
  scoreCard.setAttribute("aria-label", "Interview score");
  const scoreWrap = element("div", "score-wrap");
  const scoreRing = element("div", "score-ring");
  scoreRing.append(element("span", "score-value", String(reportData.score)), element("span", "score-out-of", "/ 100"));
  scoreWrap.append(scoreRing);
  const summary = element("div", "score-summary");
  summary.append(
    element("span", "verdict", `✓ ${reportData.verdict}`),
    element("h2", "", reportData.title),
    element("p", "", reportData.summary)
  );
  scoreCard.append(scoreWrap, summary);

  const strengths = makeFeedbackCard("↗", "strength-icon", "What went well", "Keep leaning into these strengths.", reportData.strengths);
  const improvements = makeFeedbackCard("↗", "improve-icon", "Room to improve", "Small details that make a big difference.", reportData.improvements);
  const topics = element("section", "card topics-card");
  topics.append(makeSectionTitle("✦", "topics-icon", "Topics to revisit", "A good place to focus next."));
  const tags = element("div", "topic-tags");
  reportData.topics.forEach((topic) => tags.append(element("span", "", topic)));
  topics.append(tags);

  const again = element("button", "button button-primary button-full report-cta");
  again.type = "button";
  again.append(document.createTextNode("Practise again "), element("span", "", "→"));
  again.addEventListener("click", () => {
    clearError();
    state.topic = "";
    state.difficulty = "Medium";
    renderSetup();
  });
  page.append(scoreCard, strengths, improvements, topics, again);
  app.replaceChildren(page);
}

function makeSectionTitle(iconText, iconClass, title, description) {
  const heading = element("div", "section-title");
  const icon = element("span", `section-icon ${iconClass}`, iconText);
  icon.setAttribute("aria-hidden", "true");
  const copy = element("div");
  copy.append(element("h2", "", title), element("p", "", description));
  heading.append(icon, copy);
  return heading;
}

function makeFeedbackCard(iconText, iconClass, title, description, items) {
  const card = element("section", "card feedback-card");
  card.append(makeSectionTitle(iconText, iconClass, title, description));
  const list = element("ul", "feedback-list");
  addListItems(list, items);
  card.append(list);
  return card;
}

renderSetup();
