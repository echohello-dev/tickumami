//! The tickumami server API, as the desktop app uses it. Calls block, so run them off the UI thread.
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::time::Duration;

use anyhow::{Context as _, Result, anyhow};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::model::State;

#[derive(Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Config {
    pub url: String,
    #[serde(default)]
    pub token: String,
}

impl Config {
    fn path() -> Option<PathBuf> {
        Some(dirs::config_dir()?.join("tickumami").join("desktop.json"))
    }

    /// Environment variables win, so a launch from a terminal can point somewhere else.
    pub fn load() -> Self {
        let saved: Option<Config> = Self::path()
            .and_then(|p| std::fs::read(p).ok())
            .and_then(|b| serde_json::from_slice(&b).ok());
        let mut config = saved.unwrap_or_default();
        if let Ok(url) = std::env::var("TICKUMAMI_URL") {
            config.url = url;
        }
        if let Ok(token) = std::env::var("TICKUMAMI_TOKEN") {
            config.token = token;
        }
        if config.url.is_empty() {
            config.url = "http://127.0.0.1:4747".into();
        }
        config
    }

    pub fn save(&self) -> Result<()> {
        let path = Self::path().context("no config directory")?;
        std::fs::create_dir_all(path.parent().context("no parent")?)?;
        std::fs::write(&path, serde_json::to_vec_pretty(self)?)?;
        // The file holds a token.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))?;
        }
        Ok(())
    }
}

#[derive(Debug)]
pub enum ApiError {
    Unauthorised,
    Other(anyhow::Error),
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ApiError::Unauthorised => write!(f, "The server did not accept the token."),
            ApiError::Other(e) => write!(f, "{e}"),
        }
    }
}

fn fail(error: ureq::Error) -> ApiError {
    match error {
        ureq::Error::StatusCode(401) => ApiError::Unauthorised,
        ureq::Error::StatusCode(code) => ApiError::Other(anyhow!("The server answered {code}.")),
        other => ApiError::Other(anyhow!("Can't reach the server: {other}")),
    }
}

#[derive(Clone)]
pub struct Client {
    config: Config,
    agent: ureq::Agent,
}

impl Client {
    pub fn new(config: Config) -> Self {
        let agent = ureq::Agent::config_builder()
            .timeout_connect(Some(Duration::from_secs(5)))
            .timeout_recv_response(Some(Duration::from_secs(15)))
            .build()
            .into();
        Self { config, agent }
    }

    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.config.url.trim_end_matches('/'))
    }

    fn get(&self, path: &str) -> Result<Value, ApiError> {
        let mut request = self.agent.get(self.url(path));
        if !self.config.token.is_empty() {
            request = request.header("Authorization", format!("Bearer {}", self.config.token));
        }
        request
            .call()
            .map_err(fail)?
            .body_mut()
            .read_json()
            .map_err(fail)
    }

    fn post(&self, path: &str, body: Value) -> Result<Value, ApiError> {
        let mut request = self.agent.post(self.url(path));
        if !self.config.token.is_empty() {
            request = request.header("Authorization", format!("Bearer {}", self.config.token));
        }
        request
            .send_json(body)
            .map_err(fail)?
            .body_mut()
            .read_json()
            .map_err(fail)
    }

    pub fn state(&self) -> Result<State, ApiError> {
        let mut data = self.get("/api/state")?;
        serde_json::from_value(data["state"].take()).map_err(|e| ApiError::Other(e.into()))
    }

    pub fn commands(&self, commands: Vec<Value>) -> Result<(), ApiError> {
        self.post("/api/commands", json!({ "commands": commands }))
            .map(drop)
    }

    pub fn quick_add(&self, text: &str) -> Result<(), ApiError> {
        self.post("/api/quickadd", json!({ "text": text, "actor": "desktop" }))
            .map(drop)
    }

    /// Task ids matching a saved filter's query, in the server's order.
    pub fn filter(&self, query: &str) -> Result<Vec<String>, ApiError> {
        let encoded: String = query
            .bytes()
            .map(|b| {
                if b.is_ascii_alphanumeric() {
                    (b as char).to_string()
                } else {
                    format!("%{b:02X}")
                }
            })
            .collect();
        let data = self.get(&format!("/api/tasks?filter={encoded}"))?;
        let lists = data["lists"].as_array().cloned().unwrap_or_default();
        Ok(lists
            .iter()
            .flat_map(|l| l["tasks"].as_array().cloned().unwrap_or_default())
            .filter_map(|t| t["id"].as_str().map(String::from))
            .collect())
    }

    /// Calls `changed` whenever the server reports a new revision. Returns when the stream drops.
    pub fn watch(&self, mut changed: impl FnMut() -> bool) {
        // A separate agent: the stream is meant to stay open.
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_connect(Some(Duration::from_secs(5)))
            .timeout_recv_body(Some(Duration::from_secs(70)))
            .build()
            .into();
        let mut request = agent.get(self.url("/api/events"));
        if !self.config.token.is_empty() {
            request = request.header("Authorization", format!("Bearer {}", self.config.token));
        }
        let Ok(response) = request.call() else { return };
        for line in BufReader::new(response.into_body().into_reader()).lines() {
            match line {
                Ok(line) if line.starts_with("data:") => {
                    if !changed() {
                        return;
                    }
                }
                Ok(_) => {}
                Err(_) => return,
            }
        }
    }
}
