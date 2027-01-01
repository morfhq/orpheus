//! Questions an agent asks that can be answered without opening the terminal.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// Above this the detail is cut and the interface doesn't offer "Allow".
const MAX_DETAIL: usize = 200_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QuestionKind {
    Permission,
    Choice,
    /// Claude's plan, whose Markdown is in `detail`.
    Plan,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Question {
    /// Keeps an answer from landing on a request other than the one the user saw.
    pub id: String,
    pub kind: QuestionKind,
    pub text: String,
    /// The whole command or file.
    pub detail: String,
    pub options: Vec<String>,
    /// `false` when the detail had to be cut.
    pub complete: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Answer {
    pub question_id: String,
    #[serde(default)]
    pub allow: Option<bool>,
    #[serde(default)]
    pub choice: Option<usize>,
    /// Free text: reason for denying, or an answer outside the options.
    #[serde(default)]
    pub message: Option<String>,
    /// Don't answer: let the agent show its own dialog in the terminal. Needed
    /// with Codex, which shows nothing while the hook waits.
    #[serde(default)]
    pub release: bool,
}

/// Builds the question from a `PermissionRequest`. `None` when only the
/// terminal knows how to answer (several questions at once or multiple choice).
pub fn from_request(id: String, tool: &str, input: &Value) -> Option<Question> {
    if tool == "AskUserQuestion" {
        let list = input["questions"].as_array()?;
        let [q] = list.as_slice() else { return None };
        if q["multiSelect"].as_bool() == Some(true) {
            return None;
        }
        let options: Vec<String> = q["options"]
            .as_array()?
            .iter()
            .filter_map(|o| o["label"].as_str().map(String::from))
            .collect();
        // Without options only a session that takes free text can be answered here.
        if options.is_empty() && input["freeText"] != true {
            return None;
        }
        return Some(Question {
            id,
            kind: QuestionKind::Choice,
            text: q["question"].as_str()?.to_string(),
            detail: String::new(),
            options,
            complete: true,
        });
    }
    if matches!(
        tool,
        "ExitPlanMode" | "submit_plan" | "request_plan_approval" | "plan_approval"
    ) {
        let plan = input["plan"]
            .as_str()
            .or_else(|| input["markdown"].as_str())
            .or_else(|| input["summary"].as_str())
            .or_else(|| input["content"].as_str())
            .filter(|p| !p.trim().is_empty())?;
        let (detail, complete) = capped(plan);
        return Some(Question {
            id,
            kind: QuestionKind::Plan,
            text: "Approve this plan?".into(),
            detail,
            options: Vec::new(),
            complete,
        });
    }
    let detail = match (tool, input["command"].as_str()) {
        ("Bash" | "apply_patch", Some(command)) => command.to_string(),
        _ => serde_json::to_string_pretty(input).unwrap_or_default(),
    };
    let (detail, complete) = capped(&detail);
    Some(Question {
        id,
        kind: QuestionKind::Permission,
        text: format!("Can I use {tool}?"),
        detail,
        options: Vec::new(),
        complete,
    })
}

/// The detail as far as it is shown, and whether that is all of it.
fn capped(detail: &str) -> (String, bool) {
    let complete = detail.chars().count() <= MAX_DETAIL;
    (detail.chars().take(MAX_DETAIL).collect(), complete)
}

/// The decision the hook returns to Claude.
pub fn decision(question: &Question, input: &Value, answer: &Answer) -> Option<Value> {
    let decision = match question.kind {
        QuestionKind::Permission => match answer.allow? {
            true if question.complete => json!({ "behavior": "allow" }),
            true => return None,
            false => json!({
                "behavior": "deny",
                "message": answer.message.clone().unwrap_or_else(|| "The user denied it.".into()),
            }),
        },
        QuestionKind::Plan => match answer.allow {
            // The same mode as "manually approve edits": an approval from here
            // never leaves the agent freer than that.
            Some(true) if question.complete => json!({
                "behavior": "allow",
                "updatedInput": input,
                "updatedPermissions": [{ "type": "setMode", "mode": "default", "destination": "session" }],
            }),
            Some(true) => return None,
            // Free text comes without `allow`, and only ever asks for changes.
            None if answer.message.is_none() => return None,
            _ => json!({
                "behavior": "deny",
                "message": answer.message.clone().unwrap_or_else(|| {
                    "The user wants changes to the plan. Ask what to change.".into()
                }),
            }),
        },
        QuestionKind::Choice => {
            let chosen = match (answer.choice, &answer.message) {
                (Some(i), _) => question.options.get(i)?.clone(),
                (None, Some(text)) => text.clone(),
                (None, None) => return None,
            };
            let mut updated = input.clone();
            updated["answers"] = json!({ question.text.clone(): chosen });
            json!({ "behavior": "allow", "updatedInput": updated })
        }
    };
    Some(json!({
        "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": decision }
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answer(allow: Option<bool>, choice: Option<usize>) -> Answer {
        Answer {
            question_id: "q".into(),
            allow,
            choice,
            message: None,
            release: false,
        }
    }

    #[test]
    fn permission_shows_the_whole_command() {
        let input = json!({ "command": "rm -rf build && make", "description": "clean" });
        let q = from_request("q".into(), "Bash", &input).unwrap();
        assert_eq!(q.detail, "rm -rf build && make");
        let out = decision(&q, &input, &answer(Some(true), None)).unwrap();
        assert_eq!(out["hookSpecificOutput"]["decision"]["behavior"], "allow");
    }

    #[test]
    fn a_cut_command_cannot_be_allowed() {
        let input = json!({ "command": "x".repeat(MAX_DETAIL + 1) });
        let q = from_request("q".into(), "Bash", &input).unwrap();
        assert!(!q.complete);
        assert!(decision(&q, &input, &answer(Some(true), None)).is_none());
        assert!(decision(&q, &input, &answer(Some(false), None)).is_some());
    }

    fn plan(text: &str) -> (Value, Question) {
        let input = json!({ "plan": text, "planFilePath": "/tmp/plan.md" });
        let q = from_request("q".into(), "ExitPlanMode", &input).unwrap();
        (input, q)
    }

    fn behavior(out: &Value) -> &Value {
        &out["hookSpecificOutput"]["decision"]
    }

    #[test]
    fn a_plan_is_approved_with_manual_edits() {
        let (input, q) = plan("# Plan\n\n1. Do it");
        assert_eq!(q.kind, QuestionKind::Plan);
        assert_eq!(q.detail, "# Plan\n\n1. Do it");
        let out = decision(&q, &input, &answer(Some(true), None)).unwrap();
        assert_eq!(behavior(&out)["behavior"], "allow");
        assert_eq!(behavior(&out)["updatedInput"], input);
        assert_eq!(behavior(&out)["updatedPermissions"][0]["mode"], "default");
    }

    #[test]
    fn a_plan_takes_changes_as_text_and_never_approves_by_it() {
        let (input, q) = plan("1. Do it");
        for allow in [Some(false), None] {
            let changes = Answer {
                message: Some("add tests".into()),
                ..answer(allow, None)
            };
            let out = decision(&q, &input, &changes).unwrap();
            assert_eq!(behavior(&out)["behavior"], "deny");
            assert_eq!(behavior(&out)["message"], "add tests");
        }
        assert!(decision(&q, &input, &answer(None, None)).is_none());
        // An older interface denies without a text.
        let out = decision(&q, &input, &answer(Some(false), None)).unwrap();
        assert_eq!(behavior(&out)["behavior"], "deny");
    }

    #[test]
    fn a_cut_plan_cannot_be_approved() {
        let (input, q) = plan(&"x".repeat(MAX_DETAIL + 1));
        assert!(!q.complete);
        assert!(decision(&q, &input, &answer(Some(true), None)).is_none());
        assert!(decision(&q, &input, &answer(Some(false), None)).is_some());
    }

    #[test]
    fn a_plan_without_text_stays_in_the_terminal() {
        assert!(from_request("q".into(), "ExitPlanMode", &json!({})).is_none());
    }

    #[test]
    fn antigravity_and_opencode_plan_tools_build_plan_questions() {
        for tool in ["submit_plan", "request_plan_approval", "plan_approval"] {
            let q = from_request(
                "p1".into(),
                tool,
                &json!({ "markdown": "# Step 1\nDo work" }),
            )
            .unwrap();
            assert_eq!(q.kind, QuestionKind::Plan);
            assert_eq!(q.detail, "# Step 1\nDo work");
        }
    }

    #[test]
    fn choice_fills_the_answers() {
        let input = json!({ "questions": [{ "question": "Color?", "options": [{ "label": "blue" }, { "label": "green" }] }] });
        let q = from_request("q".into(), "AskUserQuestion", &input).unwrap();
        let out = decision(&q, &input, &answer(None, Some(1))).unwrap();
        let updated = &out["hookSpecificOutput"]["decision"]["updatedInput"];
        assert_eq!(updated["answers"]["Color?"], "green");
        assert!(decision(&q, &input, &answer(None, Some(5))).is_none());
    }
}
