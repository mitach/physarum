//! Questions for the window that something outside of it waits on.

use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::mpsc::{self, Sender};
use std::time::Duration;

type Answer = Result<String, String>;

#[derive(Default)]
pub struct Calls {
    waiting: Mutex<(u64, HashMap<u64, Sender<Answer>>)>,
}

impl Calls {
    /// Hand a new question to `send`, and wait for its answer.
    pub fn ask(&self, wait: Duration, send: impl FnOnce(u64)) -> Answer {
        let (tx, rx) = mpsc::channel();
        let id = {
            let mut waiting = self.waiting.lock().unwrap();
            waiting.0 += 1;
            let id = waiting.0;
            waiting.1.insert(id, tx);
            id
        };
        send(id);
        let answer = rx.recv_timeout(wait).unwrap_or_else(|_| Err("Physarum did not answer in time. Call get_job to see what happened.".into()));
        self.waiting.lock().unwrap().1.remove(&id);
        answer
    }

    pub fn answer(&self, id: u64, answer: Answer) {
        if let Some(tx) = self.waiting.lock().unwrap().1.remove(&id) {
            let _ = tx.send(answer);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_reach_their_question() {
        let calls = Calls::default();
        std::thread::scope(|s| {
            for n in 0..4 {
                let calls = &calls;
                s.spawn(move || {
                    let answer = calls.ask(Duration::from_secs(5), |id| {
                        s.spawn(move || calls.answer(id, Ok(format!("{n}"))));
                    });
                    assert_eq!(answer, Ok(format!("{n}")));
                });
            }
        });
        assert!(calls.ask(Duration::from_millis(10), |_| {}).is_err());
        calls.answer(99, Ok(String::new()));
        assert!(calls.waiting.lock().unwrap().1.is_empty());
    }
}
