use bitcoin::{
    key::{
        rand,
        secp256k1::{Keypair, Secp256k1, SecretKey, XOnlyPublicKey},
    },
    Address, Network, PrivateKey,
};
use clap::{Parser, ValueEnum};
use rayon::prelude::*;
use std::time::Instant;

const BECH32_CHARSET: &str = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

#[derive(Copy, Clone, Debug, ValueEnum)]
enum Net {
    Bitcoin,
    Testnet,
    Signet,
    Regtest,
}

impl From<Net> for Network {
    fn from(value: Net) -> Self {
        match value {
            Net::Bitcoin => Network::Bitcoin,
            Net::Testnet => Network::Testnet,
            Net::Signet => Network::Signet,
            Net::Regtest => Network::Regtest,
        }
    }
}

#[derive(Parser, Debug)]
#[command(author, version, about = "Brute-force vanity Taproot (P2TR) bech32m addresses", long_about = None)]
struct Args {
    /// Pattern to match (bech32 data part characters only)
    #[arg(short, long)]
    pattern: String,

    /// If set, match address suffix instead of prefix
    #[arg(short, long, default_value_t = false)]
    suffix: bool,

    /// Network to generate addresses for
    #[arg(long, value_enum, default_value_t = Net::Bitcoin)]
    network: Net,

    /// Number of keys to try per batch (higher = smoother H/s output)
    #[arg(long, default_value_t = 1_000_000)]
    batch: usize,
}

fn hrp_for_network(network: Network) -> &'static str {
    match network {
        Network::Bitcoin => "bc",
        Network::Testnet | Network::Signet => "tb",
        Network::Regtest => "bcrt",
        _ => "bc",
    }
}

fn validate_pattern(pattern: &str) -> Result<(), String> {
    if pattern.is_empty() {
        return Err("pattern cannot be empty".to_string());
    }
    if pattern.chars().any(|c| c.is_ascii_uppercase()) {
        return Err("pattern must be lowercase (bech32 is case-insensitive but addresses are typically lowercase)".to_string());
    }
    if pattern.chars().any(|c| !BECH32_CHARSET.contains(c)) {
        return Err(format!(
            "pattern contains invalid bech32 characters; allowed charset: {BECH32_CHARSET}"
        ));
    }
    Ok(())
}

fn main() {
    let args = Args::parse();
    if let Err(e) = validate_pattern(&args.pattern) {
        eprintln!("Invalid --pattern: {e}");
        std::process::exit(2);
    }

    let network: Network = args.network.into();
    let secp = Secp256k1::new();

    let prefix = format!("{}1p{}", hrp_for_network(network), args.pattern);

    loop {
        let start_time = Instant::now();

        let hit = (0..args.batch)
            .into_par_iter()
            .filter_map(|_| {
                let mut rng = rand::thread_rng();
                let secret = SecretKey::new(&mut rng);
                let keypair = Keypair::from_secret_key(&secp, &secret);
                let (x_only_public_key, _parity) = XOnlyPublicKey::from_keypair(&keypair);

                let address = Address::p2tr(&secp, x_only_public_key, None, network);
                let address_str = address.to_string();

                let matched = if args.suffix {
                    address_str.ends_with(&args.pattern)
                } else {
                    address_str.starts_with(&prefix)
                };

                if matched {
                    Some((address_str, secret))
                } else {
                    None
                }
            })
            .find_any(|_| true);

        let duration_ms = start_time.elapsed().as_millis().max(1) as f64;
        let hs = args.batch as f64 / duration_ms * 1000.0;
        eprintln!("{hs:.2} H/s");

        if let Some((address_str, secret)) = hit {
            let privkey = PrivateKey::new(secret, network);

            println!("address: {address_str}");
            println!("secret_key_hex: {}", hex::encode(privkey.inner.secret_bytes()));
            println!("wif: {}", privkey.to_wif());
            break;
        }
    }
}
