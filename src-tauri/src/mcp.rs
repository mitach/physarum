//! Tools agents can use: every agent can put tasks on the user's board, and the lead of
//! a job runs that job. It speaks MCP, which both Claude and Codex support, over the
//! local listener.

use serde_json::{Value, json};

const MAX_TEXT: usize = 15_000;

/// Agents ask before each use of a tool that doesn't say this.
fn tool(name: &str, description: &str, properties: Value, required: &[&str]) -> Value {
    json!({
        "name": name,
        "description": description,
        "inputSchema": { "type": "object", "properties": properties, "required": required },
        "annotations": { "readOnlyHint": false, "destructiveHint": false, "openWorldHint": false }
    })
}

fn text(description: &str) -> Value {
    json!({ "type": "string", "description": description })
}

fn tools(lead: bool) -> Vec<Value> {
    if !lead {
        return vec![tool(
            "add_task",
            "Put a task on the user's task board in Physarum. Use it when the user asks for one, or when you notice something worth doing that is outside your current task, such as an unrelated bug. Don't use it for the steps of your own work. Nobody starts on it until the user decides to.",
            json!({
                "title": text("What to do, in one short line."),
                "details": text("Everything another agent needs to do it without having seen this conversation.")
            }),
            &["title"],
        )];
    }
    let ids = |description: &str| json!({ "type": "array", "items": { "type": "string" }, "description": description });
    let task = |required: &[&str]| {
        json!({
            "type": "object",
            "properties": {
                "id": text("Short and unique, such as T1."),
                "title": text("What to do, in one short line."),
                "details": text("Everything the agent needs, since it sees nothing else: what to do, the files involved, and how to tell it is done."),
                "after": ids("Ids of tasks that must be accepted first. Empty when it can start right away.")
            },
            "required": required
        })
    };
    let list = |items: Value| json!({ "type": "array", "items": items });
    let id = || text("The task's id.");
    vec![
        tool("get_job", "See the goal, the tasks with their state, and what you are waiting for.", json!({}), &[]),
        tool(
            "propose_plan",
            "Propose the tasks for the job to the user, who can edit them. You hear when they have decided. Once approved, tasks start by themselves as soon as the ones they depend on are accepted.",
            json!({ "summary": text("The approach in a few sentences, with any choice the user should know about."), "tasks": list(task(&["id", "title", "details", "after"])) }),
            &["summary", "tasks"],
        ),
        tool(
            "change_plan",
            "Change the approved plan when something unexpected turns up: add tasks, change ones that haven't started, or drop ones that are no longer needed.",
            json!({
                "reason": text("Why, in a sentence or two for the user."),
                "add": list(task(&["id", "title", "details", "after"])),
                "change": list(task(&["id"])),
                "drop": ids("Ids of tasks that haven't started.")
            }),
            &["reason"],
        ),
        tool("review_task", "See what a finished task changed, what its agent said and how the checks went.", json!({ "id": id() }), &["id"]),
        tool("accept_task", "Merge a finished task into the job's branch, which lets the tasks that depend on it start.", json!({ "id": id(), "note": text("What was done, in one line.") }), &["id"]),
        tool("message_task", "Send a message to the agent of a task that has stopped: an answer to its question, or what to fix. It then goes back to work.", json!({ "id": id(), "text": text("The message.") }), &["id", "text"]),
        tool("ask_user", "Ask the user something that you can't decide yourself. Stop after this. You get the answer as a message.", json!({ "question": text("The question, with your suggestion.") }), &["question"]),
        tool("finish_job", "Hand the job to the user for a final review, once every task is accepted and the goal is met.", json!({ "summary": text("What was done, how to try it, and anything left open.") }), &["summary"]),
    ]
}

/// The task in a call to add_task.
pub fn task_text(arguments: &Value) -> Result<String, String> {
    let text = |name: &str| arguments[name].as_str().unwrap_or_default().trim().to_string();
    let title = text("title").replace(['\r', '\n'], " ");
    if title.is_empty() {
        return Err("A task needs a title.".into());
    }
    let task = format!("{title}\n{}", text("details")).trim().to_string();
    if task.len() > MAX_TEXT {
        return Err(format!("That is too long. Keep it under {MAX_TEXT} characters."));
    }
    Ok(task)
}

/// Answer one message, using `call` to run a tool. None for notifications, which get no answer.
pub fn answer(body: &[u8], lead: bool, call: impl FnOnce(&str, &Value) -> Result<String, String>) -> Option<Value> {
    let Ok(message) = serde_json::from_slice::<Value>(body) else {
        return Some(json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": "Not valid JSON" } }));
    };
    let id = message.get("id").filter(|id| !id.is_null())?;
    let params = &message["params"];
    let result = match message["method"].as_str()? {
        "initialize" => json!({
            "protocolVersion": params["protocolVersion"].as_str().unwrap_or("2025-06-18"),
            "capabilities": { "tools": {} },
            "serverInfo": { "name": "physarum", "version": env!("CARGO_PKG_VERSION") }
        }),
        "ping" => json!({}),
        "tools/list" => json!({ "tools": tools(lead) }),
        "tools/call" if tools(lead).iter().any(|t| t["name"] == params["name"]) => {
            let (text, failed) = call(params["name"].as_str()?, &params["arguments"]).map_or_else(|e| (e, true), |text| (text, false));
            json!({ "content": [{ "type": "text", "text": text }], "isError": failed })
        }
        _ => return Some(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": "Not supported" } })),
    };
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(message: Value, lead: bool) -> Option<Value> {
        answer(message.to_string().as_bytes(), lead, |name, arguments| if name == "add_task" { task_text(arguments) } else { Ok(name.into()) })
    }
    fn call(name: &str, arguments: Value, lead: bool) -> Value {
        ask(json!({ "jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": { "name": name, "arguments": arguments } }), lead).unwrap()
    }

    #[test]
    fn agents_can_find_and_use_the_tool() {
        let hello = ask(json!({ "id": 0, "method": "initialize", "params": { "protocolVersion": "2025-03-26" } }), false);
        assert_eq!(hello.unwrap()["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(ask(json!({ "method": "notifications/initialized" }), false), None);
        let reply = call("add_task", json!({ "title": "Fix\nlogin", "details": "It fails.\nSee a.ts" }), false);
        assert_eq!(reply["result"]["content"][0]["text"], "Fix login\nIt fails.\nSee a.ts");
        assert_eq!((&reply["id"], &reply["result"]["isError"]), (&json!(7), &json!(false)));
    }

    #[test]
    fn only_the_lead_can_run_a_job() {
        let names = |lead| ask(json!({ "id": 1, "method": "tools/list" }), lead).unwrap()["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        assert_eq!(names(false), ["add_task"]);
        assert!(names(true).contains(&"accept_task".to_string()));
        assert!(call("accept_task", json!({}), false)["error"].is_object());
        assert_eq!(call("accept_task", json!({}), true)["result"]["content"][0]["text"], "accept_task");
    }

    #[test]
    fn bad_requests_are_explained() {
        for arguments in [json!({}), json!({ "title": " " }), json!({ "title": "x", "details": "y".repeat(MAX_TEXT) })] {
            assert_eq!(call("add_task", arguments, false)["result"]["isError"], true);
        }
        assert!(ask(json!({ "id": 1, "method": "resources/list" }), false).unwrap()["error"].is_object());
        assert!(answer(b"{", false, |_, _| Ok(String::new())).unwrap()["error"].is_object());
    }
}
