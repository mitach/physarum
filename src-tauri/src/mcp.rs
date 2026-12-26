//! Tools agents can use: every agent can put tasks on the user's board, and the lead of
//! a job runs that job. It speaks MCP, which both Claude and Codex support, over the
//! local listener.

use serde_json::{Value, json};

const MAX_TEXT: usize = 15_000;

/// What an agent does here, which decides the tools it gets.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Access {
    /// Works on something of its own.
    Agent,
    /// Works on a part of a job, together with others.
    Team,
    /// Leads a job.
    Lead,
}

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

fn tools(access: Access) -> Vec<Value> {
    let note = || {
        vec![
            tool("add_note", "Share something with every agent on this job: a decision, a name, a trap, or a problem you noticed outside your task.", json!({ "text": text("What the others need to know, in a few sentences.") }), &["text"]),
            tool("read_notes", "Read what the agents on this job have shared so far.", json!({ "ids": { "type": "array", "items": { "type": "string" }, "description": "Only these notes, such as N3. Leave it out for all of them." } }), &[]),
        ]
    };
    if access == Access::Team {
        let message = tool(
            "message_agent",
            "Write to the agent of another task in this job, when it has to act on something. It arrives once that agent is free.",
            json!({ "task": text("The other task's id, or \"lead\"."), "text": text("The message, with everything they need to act on it.") }),
            &["task", "text"],
        );
        return [note(), vec![message]].concat();
    }
    if access == Access::Agent {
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
                "after": ids("Ids of tasks that must be accepted first. Empty when it can start right away."),
                "role": text("One of the roles you were told about, if one fits."),
                "agent": text("The agent to use, when it shouldn't be the usual one."),
                "model": text("The model to use, when its default isn't right."),
                "files": ids("Files and folders it will change, from the project's root. Tasks that share some don't run at the same time."),
                "compete": json!({ "type": "boolean", "description": "Have two agents do it, and keep the better result. Only if the user allowed it." })
            },
            "required": required
        })
    };
    let list = |items: Value| json!({ "type": "array", "items": items });
    let id = || text("The task's id.");
    let own = vec![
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
        tool("look_at_task", "See what a task's agent is doing: the end of its terminal and its changes so far.", json!({ "id": id() }), &["id"]),
        tool("stop_task", "Interrupt a task's agent, when it is going the wrong way. Follow up with message_task or change_plan.", json!({ "id": id() }), &["id"]),
        tool(
            "tidy_notes",
            "Keep the shared notes few and short, since every agent that starts reads them. A merged text replaces the notes it names.",
            json!({
                "merge": list(json!({ "type": "object", "properties": { "notes": ids("Ids of the notes it replaces."), "text": text("What is still worth knowing from them, in a few sentences.") }, "required": ["notes", "text"] })),
                "drop": ids("Ids of notes that nobody needs any more.")
            }),
            &[],
        ),
        tool("ask_user", "Ask the user something that you can't decide yourself. Stop after this. You get the answer as a message.", json!({ "question": text("The question, with your suggestion.") }), &["question"]),
        tool("finish_job", "Hand the job to the user for a final review, once every task is accepted and the goal is met.", json!({ "summary": text("What was done, how to try it, and anything left open."), "despite": text("Only when the checks fail for a reason older than this job: that reason."), "learned": text("What would have saved you time in this project, for the next lead. A few short lines."), "tried": text("How the result was tried, and what happened.") }), &["summary"]),
    ];
    [own, note()].concat()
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
pub fn answer(body: &[u8], access: Access, call: impl FnOnce(&str, &Value) -> Result<String, String>) -> Option<Value> {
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
        "tools/list" => json!({ "tools": tools(access) }),
        "tools/call" if tools(access).iter().any(|t| t["name"] == params["name"]) => {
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

    fn ask(message: Value, access: Access) -> Option<Value> {
        answer(message.to_string().as_bytes(), access, |name, arguments| if name == "add_task" { task_text(arguments) } else { Ok(name.into()) })
    }
    fn call(name: &str, arguments: Value, access: Access) -> Value {
        ask(json!({ "jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": { "name": name, "arguments": arguments } }), access).unwrap()
    }

    #[test]
    fn agents_can_find_and_use_the_tool() {
        let hello = ask(json!({ "id": 0, "method": "initialize", "params": { "protocolVersion": "2025-03-26" } }), Access::Agent);
        assert_eq!(hello.unwrap()["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(ask(json!({ "method": "notifications/initialized" }), Access::Agent), None);
        let reply = call("add_task", json!({ "title": "Fix\nlogin", "details": "It fails.\nSee a.ts" }), Access::Agent);
        assert_eq!(reply["result"]["content"][0]["text"], "Fix login\nIt fails.\nSee a.ts");
        assert_eq!((&reply["id"], &reply["result"]["isError"]), (&json!(7), &json!(false)));
    }

    #[test]
    fn only_the_lead_can_run_a_job() {
        let names = |access| ask(json!({ "id": 1, "method": "tools/list" }), access).unwrap()["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        assert_eq!(names(Access::Agent), ["add_task"]);
        assert_eq!(names(Access::Team), ["add_note", "read_notes", "message_agent"]);
        assert!(names(Access::Lead).contains(&"accept_task".to_string()));
        assert!(call("accept_task", json!({}), Access::Agent)["error"].is_object());
        assert!(call("accept_task", json!({}), Access::Team)["error"].is_object());
        assert_eq!(call("accept_task", json!({}), Access::Lead)["result"]["content"][0]["text"], "accept_task");
    }

    #[test]
    fn bad_requests_are_explained() {
        for arguments in [json!({}), json!({ "title": " " }), json!({ "title": "x", "details": "y".repeat(MAX_TEXT) })] {
            assert_eq!(call("add_task", arguments, Access::Agent)["result"]["isError"], true);
        }
        assert!(ask(json!({ "id": 1, "method": "resources/list" }), Access::Agent).unwrap()["error"].is_object());
        assert!(answer(b"{", Access::Agent, |_, _| Ok(String::new())).unwrap()["error"].is_object());
    }
}
