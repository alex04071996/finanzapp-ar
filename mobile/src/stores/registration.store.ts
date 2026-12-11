import { create } from 'zustand';

// Estado temporal del registro de 2 pasos. Sin persistencia: solo vive mientras
// el usuario está en el flujo. Se limpia tras un registro exitoso o al volver.
interface RegistrationState {
  username: string;
  password: string;
  full_name: string;
  email: string;
  invitation_code: string;
  setStep1Data: (
    data: Omit<RegistrationState, 'setStep1Data' | 'clearData'>,
  ) => void;
  clearData: () => void;
}

const EMPTY = {
  username: '',
  password: '',
  full_name: '',
  email: '',
  invitation_code: '',
};

export const useRegistrationStore = create<RegistrationState>((set) => ({
  ...EMPTY,
  setStep1Data: (data) => set({ ...data }),
  clearData: () => set({ ...EMPTY }),
}));
