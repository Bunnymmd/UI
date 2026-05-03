export type Message = {
  id: string;
  role: "user" | "model";
  content: string; // User's prompt 
  code?: string;   // The generated code associated with this turn context
};
