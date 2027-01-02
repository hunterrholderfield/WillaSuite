import { create } from "zustand";

interface Question {
  name: string;
  wrong: boolean;
  answer(p: string | null): void;
}
/** The file that is waiting for its password. */
export const usePassword = create<{ question: Question | null }>(() => ({ question: null }));
export const askPassword = (name: string, wrong: boolean) =>
  new Promise<string | null>((resolve) => {
    usePassword.setState({
      question: {
        name,
        wrong,
        answer(p) {
          usePassword.setState({ question: null });
          resolve(p);
        },
      },
    });
  });
