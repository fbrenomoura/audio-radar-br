import nacl from "tweetnacl";
import { blake2b } from "blakejs";

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/**
 * Pure-JS implementation of libsodium crypto_box_seal (X25519 + XSalsa20-Poly1305 + BLAKE2b nonce)
 * compatible with GitHub Actions Secrets API without WASM dependencies.
 */
export function sealGitHubSecret(secretValue: string, base64PublicKey: string): string {
  const recipientPub = base64ToBytes(base64PublicKey);
  const message = new TextEncoder().encode(secretValue);

  const ephemeral = nacl.box.keyPair();
  const nonceInput = new Uint8Array(ephemeral.publicKey.length + recipientPub.length);
  nonceInput.set(ephemeral.publicKey, 0);
  nonceInput.set(recipientPub, ephemeral.publicKey.length);
  const nonce = blake2b(nonceInput, null, nacl.box.nonceLength);

  const ciphertext = nacl.box(message, nonce, recipientPub, ephemeral.secretKey);
  const sealed = new Uint8Array(ephemeral.publicKey.length + ciphertext.length);
  sealed.set(ephemeral.publicKey, 0);
  sealed.set(ciphertext, ephemeral.publicKey.length);
  return bytesToBase64(sealed);
}
