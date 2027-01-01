//! Hub RPCs and shared state for the interactive browser preview.

use std::collections::VecDeque;
use std::path::PathBuf;

use anyhow::Result;

use super::*;
use crate::preview::{PreviewCommand, PreviewElement, PreviewProxy, PreviewSnapshot, PreviewState};

#[derive(Default)]
pub(super) struct PreviewRuntime {
    pub proxy: Option<PreviewProxy>,
    pub state: PreviewState,
    pub commands: VecDeque<PreviewCommand>,
}

impl Hub {
    pub fn preview_start(&self, target_url: &str) -> Result<PreviewState> {
        let mut preview = self.preview.lock().unwrap();
        if preview.proxy.is_none() {
            preview.proxy = Some(PreviewProxy::start()?);
        }
        let proxy_url = preview.proxy.as_ref().unwrap().set_target(target_url)?;
        preview.state = PreviewState {
            target_url: Some(target_url.to_string()),
            proxy_url: Some(proxy_url),
            ..Default::default()
        };
        Ok(preview.state.clone())
    }

    /// The browser for any site, and its saved logins. Only the interface reaches
    /// it: agents are left with the preview of local pages.
    pub fn browsers(&self) -> &crate::browser::Browsers {
        &self.browsers
    }

    pub fn browser_screenshot(&self, id: &str) -> Result<PathBuf> {
        self.browsers
            .screenshot(id, &self.config.data_dir.join("attachments"))
    }

    pub fn preview_state(&self) -> PreviewState {
        self.preview.lock().unwrap().state.clone()
    }

    pub fn preview_report(
        &self,
        selected: Option<PreviewElement>,
        snapshot: Option<PreviewSnapshot>,
    ) -> PreviewState {
        let mut preview = self.preview.lock().unwrap();
        if selected.is_none() && snapshot.is_none() {
            preview.state.selected = None;
            preview.state.snapshot = None;
        }
        if let Some(el) = selected {
            preview.state.selected = Some(el);
        }
        if let Some(snap) = snapshot {
            preview.state.snapshot = Some(snap);
        }
        preview.state.clone()
    }

    pub fn preview_command(&self, cmd: PreviewCommand) -> Vec<PreviewCommand> {
        let mut preview = self.preview.lock().unwrap();
        preview.commands.push_back(cmd);
        preview.commands.iter().cloned().collect()
    }

    pub fn preview_poll_commands(&self) -> Vec<PreviewCommand> {
        let mut preview = self.preview.lock().unwrap();
        preview.commands.drain(..).collect()
    }

    pub fn preview_screenshot(
        &self,
        target_url: &str,
        width: u32,
        height: u32,
    ) -> Result<Option<PathBuf>> {
        crate::preview::capture_screenshot(
            target_url,
            &self.config.data_dir.join("attachments"),
            width,
            height,
        )
    }
}
