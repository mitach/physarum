//! A tool agents can use to put tasks on the user's board. It speaks MCP, which both
//! Claude and Codex support, over the local listener.

use serde_json::{Value, json};

const MAX_TEXT: usize = 15_000;

fn tool() -> Value {
    json!({
        "name": "add_task",
        "description": "Put a task on the user's task board in Physarum. Use it when the user asks for one, or when you notice something worth doing that is outside your current task, such as an unrelated bug. Don't use it for the steps of your own work. Nobody starts on it until the user decides to.",
        // Codex asks before each use of a tool that doesn't say this.
        "annotations": { "readOnlyHint": false, "destructiveHint": false, "openWorldHint": false },
        "inputSchema": {
            "type": "object",
            "properties": {
                "title": { "type": "string", "description": "What to do, in one short line." },
                "details": { "type": "string", "description": "Everything another agent needs to do it without having seen this conversation." }
            },
            "required": ["title"]
        }
    })
}

/// Answer one message. None for notifications, which get no answer.
pub fn answer(body: &[u8], add: impl FnOnce(String) -> Result<(), String>) -> Option<Value> {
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
        "tools/list" => json!({ "tools": [tool()] }),
        "tools/call" if params["name"] == "add_task" => {
            let text = |name: &str| params["arguments"][name].as_str().unwrap_or_default().trim().to_string();
            let title = text("title").replace(['\r', '\n'], " ");
            let task = format!("{title}\n{}", text("details")).trim().to_string();
            let done = if title.is_empty() {
                Err("A task needs a title.".to_string())
            } else if task.len() > MAX_TEXT {
                Err(format!("That is too long. Keep it under {MAX_TEXT} characters."))
            } else {
                add(task)
            };
            let (text, failed) = done.map_or_else(|e| (e, true), |_| ("Added to the board. The user decides when it starts.".into(), false));
            json!({ "content": [{ "type": "text", "text": text }], "isError": failed })
        }
        _ => return Some(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": "Not supported" } })),
    };
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(message: Value) -> (Option<Value>, Option<String>) {
        let mut added = None;
        let reply = answer(message.to_string().as_bytes(), |task| {
            added = Some(task);
            Ok(())
        });
        (reply, added)
    }
    fn call(arguments: Value) -> (Option<Value>, Option<String>) {
        ask(json!({ "jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": { "name": "add_task", "arguments": arguments } }))
    }

    #[test]
    fn agents_can_find_and_use_the_tool() {
        let (hello, _) = ask(json!({ "id": 0, "method": "initialize", "params": { "protocolVersion": "2025-03-26" } }));
        assert_eq!(hello.unwrap()["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(ask(json!({ "method": "notifications/initialized" })).0, None);
        assert_eq!(ask(json!({ "id": 1, "method": "tools/list" })).0.unwrap()["result"]["tools"][0]["name"], "add_task");
        let (reply, added) = call(json!({ "title": "Fix\nlogin", "details": "It fails.\nSee a.ts" }));
        assert_eq!(added.unwrap(), "Fix login\nIt fails.\nSee a.ts");
        assert_eq!((&reply.as_ref().unwrap()["id"], &reply.as_ref().unwrap()["result"]["isError"]), (&json!(7), &json!(false)));
    }

    #[test]
    fn bad_requests_are_explained() {
        for arguments in [json!({}), json!({ "title": " " }), json!({ "title": "x", "details": "y".repeat(MAX_TEXT) })] {
            let (reply, added) = call(arguments);
            assert!(added.is_none() && reply.unwrap()["result"]["isError"] == true);
        }
        assert!(ask(json!({ "id": 1, "method": "resources/list" })).0.unwrap()["error"].is_object());
        assert!(answer(b"{", |_| Ok(())).unwrap()["error"].is_object());
    }
}
