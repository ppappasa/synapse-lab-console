//! A small HTTP server standing in for a customer's SMS gateway: it keeps every request it got and
//! answers what the test asked for (`TEST-SMS-*`).

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// One request as the gateway received it.
#[derive(Debug, Clone)]
pub struct GatewayRequest {
    /// `POST /send HTTP/1.1`.
    pub line: String,
    /// Header names lower-cased.
    pub headers: Vec<(String, String)>,
    pub body: String,
}

impl GatewayRequest {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.as_str())
    }
}

/// How the gateway answers every request.
pub struct GatewayAnswer {
    pub status: u16,
    pub headers: Vec<(&'static str, String)>,
    pub body: &'static str,
    /// Waits this long before answering.
    pub delay: Duration,
}

impl GatewayAnswer {
    pub fn status(status: u16) -> Self {
        Self {
            status,
            headers: Vec::new(),
            body: "",
            delay: Duration::ZERO,
        }
    }

    pub fn body(body: &'static str) -> Self {
        Self {
            body,
            ..Self::status(200)
        }
    }
}

/// Starts a gateway on the loopback address. Returns its port and the requests it received.
pub fn fake_gateway(answer: GatewayAnswer) -> (u16, Arc<Mutex<Vec<GatewayRequest>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&seen);
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else { return };
            let Ok(mut out) = stream.try_clone() else {
                continue;
            };
            let mut input = BufReader::new(stream);
            let mut line = String::new();
            // A TLS hello is not a text line; answer nothing to it.
            if input.read_line(&mut line).is_err() || !line.ends_with("HTTP/1.1\r\n") {
                continue;
            }
            let request_line = line.trim_end().to_owned();
            let mut headers = Vec::new();
            loop {
                line.clear();
                if input.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                    break;
                }
                if let Some((name, value)) = line.split_once(':') {
                    headers.push((name.to_ascii_lowercase(), value.trim().to_owned()));
                }
            }
            let length = headers
                .iter()
                .find(|(n, _)| n == "content-length")
                .and_then(|(_, v)| v.parse::<usize>().ok())
                .unwrap_or(0);
            let mut body = vec![0; length];
            if input.read_exact(&mut body).is_err() {
                continue;
            }
            log.lock().unwrap().push(GatewayRequest {
                line: request_line,
                headers,
                body: String::from_utf8_lossy(&body).into_owned(),
            });
            std::thread::sleep(answer.delay);
            let mut head = format!(
                "HTTP/1.1 {} X\r\nContent-Length: {}\r\nConnection: close\r\n",
                answer.status,
                answer.body.len()
            );
            for (name, value) in &answer.headers {
                head.push_str(&format!("{name}: {value}\r\n"));
            }
            head.push_str("\r\n");
            let _ = out.write_all(head.as_bytes());
            let _ = out.write_all(answer.body.as_bytes());
        }
    });
    (port, seen)
}
