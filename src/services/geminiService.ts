import { GoogleGenAI, Type } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const systemInstruction = `You are an expert frontend developer and UX/UI designer. 
Your task is to generate beautiful, modern, accessible, and responsive user interfaces using HTML and Tailwind CSS.
Always return a complete, valid HTML5 document. 

Requirements:
1. Start with \`<!DOCTYPE html>\`
2. Include Tailwind CSS via CDN: \`<script src="https://unpkg.com/@tailwindcss/browser@4"></script>\`
3. Optional: Include Lucide icons if needed: \`<script src="https://unpkg.com/lucide@latest"></script>\` and initialize them with \`<script>lucide.createIcons();</script>\` at the end of the body.
4. Optional: Include Google Fonts (e.g., Inter, Space Grotesk) to make the typography beautiful.
5. Provide a complete, fully functional UI. Use placeholder images (e.g., Unsplash source or UI Faces) and realistic dummy text.
6. Make it responsive (mobile-first approach).
7. Apply good design principles: sufficient contrast, whitespace, visual hierarchy, polished colors (avoid generic blue everywhere).
8. Use interactive elements: hover states, transitions, basic inline scripts if really necessary (e.g., toggling a mobile menu).

CRITICAL: You must return ONLY the complete HTML code within a single \`\`\`html codeblock. DO NOT return any markdown text besides the codeblock. DO NOT explain your code. Just give me the codeblock.`;

export async function generateUI(
  prompt: string, 
  history: {role: "user" | "model", parts: {text: string}[]}[],
  apiUrl?: string,
  apiKey?: string,
  apiModel?: string,
  temperature?: number
): Promise<string> {
  const customModel = apiModel && apiModel.trim() !== "" ? apiModel.trim() : "gpt-4o";
  const temp = temperature !== undefined ? temperature : 0.7;

  // If custom API Url is provided, try calling as OpenAI compatible endpoint
  if (apiUrl && apiKey) {
    try {
      const formattedHistory = history.map(h => ({
        role: h.role === "model" ? "assistant" : "user",
        content: h.parts[0].text
      }));
      
      const response = await fetch(apiUrl.endsWith('/chat/completions') ? apiUrl : `${apiUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: customModel,
          messages: [
            { role: "system", content: systemInstruction },
            ...formattedHistory,
            { role: "user", content: prompt }
          ],
          temperature: temp
        })
      });

      if (!response.ok) {
        throw new Error(`API Error: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();
      let text = data.choices[0]?.message?.content || "";
      
      const match = text.match(/```html\s*\n([\s\S]*?)```/);
      if (match) {
        return match[1];
      }
      return text.trim();
    } catch (e) {
      console.error("Custom API Fallback failed", e);
      throw e; // Give feedback to user
    }
  }

  // Fallback to primary Gemini client
  const contents = [...history, { role: "user" as const, parts: [{ text: prompt }] }];
  
  const response = await ai.models.generateContent({
    model: apiModel && apiModel.trim() !== "" ? apiModel.trim() : "gemini-3.1-pro-preview",
    contents,
    config: {
      systemInstruction,
      temperature: temp,
    }
  });

  let text = response.text || "";
  
  // Extract HTML block if present
  const match = text.match(/```html\s*\n([\s\S]*?)```/);
  if (match) {
    return match[1];
  }
  return text.trim(); // Fallback
}
