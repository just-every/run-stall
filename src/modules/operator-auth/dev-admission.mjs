// Share the admission registrar with the dev-only entry from the pinned rer
// package. The production entry registers no local admission.
export { devAdmitted, registerDevAdmission } from '@runeditrun/rer/modules/operator-auth/dev-admission';
