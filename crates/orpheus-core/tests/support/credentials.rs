//! A persistent in-memory store for tests. Never call the user's credential service.
use keyring::credential::{Credential, CredentialApi, CredentialBuilderApi};
use std::any::Any;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, Once};

#[derive(Default)]
struct Store(Mutex<HashMap<String, Arc<keyring::mock::MockCredential>>>);
struct Record(Arc<keyring::mock::MockCredential>);

impl CredentialBuilderApi for Store {
    fn build(&self, _: Option<&str>, _: &str, user: &str) -> keyring::Result<Box<Credential>> {
        let record = self
            .0
            .lock()
            .unwrap()
            .entry(user.into())
            .or_default()
            .clone();
        Ok(Box::new(Record(record)))
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}
impl CredentialApi for Record {
    fn set_secret(&self, value: &[u8]) -> keyring::Result<()> {
        self.0.set_secret(value)
    }
    fn get_secret(&self) -> keyring::Result<Vec<u8>> {
        self.0.get_secret()
    }
    fn delete_credential(&self) -> keyring::Result<()> {
        self.0.delete_credential()
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}
pub fn install() {
    static INIT: Once = Once::new();
    INIT.call_once(|| keyring::set_default_credential_builder(Box::<Store>::default()));
}
