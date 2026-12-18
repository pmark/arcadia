export const ACTIVATIONS_PATH = "/governed-activations";
export interface ActivationCard {
 id: string; digest: string; title: string; project: string; plan: string; revision: string;
 action: string; model: string; effort: string; actions: string[]; effect: string;
 does: string[]; never: string[];
 receipt: { status: string; reason: string; message: string; next: string } | null;
}
export interface ActivationsView { items: ActivationCard[]; canApprove: boolean; unavailable: string | null }
