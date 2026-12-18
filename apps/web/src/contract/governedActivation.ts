export const ACTIVATIONS_PATH = "/governed-activations";
/** Shown when the host has an operator login but this press didn't prove it. */
export const ACTIVATION_IDENTITY_HINT = "Approve works only from the app's Tailscale HTTPS address (https://<your Mac>.ts.net:3031) while signed in to Tailscale as the operator. This page didn't arrive that way, so the button stays off.";
export interface ActivationCard {
 id: string; digest: string; title: string; project: string; plan: string; revision: string;
 action: string; model: string; effort: string; actions: string[]; effect: string;
 does: string[]; never: string[];
 receipt: { status: string; reason: string; message: string; next: string } | null;
}
export interface ActivationsView { items: ActivationCard[]; canApprove: boolean; unavailable: string | null }
