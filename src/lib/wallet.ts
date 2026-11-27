// Freighter integration. Read-only mode never touches this module.
import { getNetworkDetails, isConnected, requestAccess, signTransaction } from "@stellar/freighter-api";

export class WalletError extends Error {}

export async function freighterAvailable(): Promise<boolean> {
  try {
    const r = await isConnected();
    return Boolean(r.isConnected);
  } catch {
    return false;
  }
}

export async function connectFreighter(expectedPassphrase: string): Promise<string> {
  if (!(await freighterAvailable())) throw new WalletError("Freighter was not detected. Install the extension or use read-only mode.");
  const access = await requestAccess();
  if (access.error) throw new WalletError(access.error.message ?? "Freighter refused access.");
  const net = await getNetworkDetails();
  if (!net.error && net.networkPassphrase !== expectedPassphrase) {
    throw new WalletError(`Freighter is on "${net.network}". Switch it to the network this election runs on.`);
  }
  return access.address;
}

export async function signWithFreighter(xdr: string, address: string, networkPassphrase: string): Promise<string> {
  const r = await signTransaction(xdr, { networkPassphrase, address });
  if (r.error) throw new WalletError(r.error.message ?? "Freighter refused to sign.");
  return r.signedTxXdr;
}
