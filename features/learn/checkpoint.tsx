"use client";
import { useState } from "react";
import { SpeakButton } from "@/components/speak-button";
import { Button } from "@/components/ui/button";
import { ArabicText } from "@/components/arabic-text";

type Scene = [
  title: string,
  passage: string,
  question: string,
  answer: string,
  reply: string,
  model: string,
];
const scenes: Partial<Record<number, Scene>> = {
  11: [
    "Meeting a classmate",
    "صباح الخير. أنا مريم. أنا طالبة. ما اسمك؟",
    "What does Maryam ask for?",
    "Your name. She says she is a student.",
    "Return the greeting and introduce yourself.",
    "صباح النور. اسمي علي.",
  ],
  17: [
    "A family visit",
    "اليوم الجمعة. أمي في المطبخ وأبي في البيت. عندنا شاي وقهوة.",
    "Which drinks are available?",
    "Tea and coffee. The visit is on Friday.",
    "Ask for a drink and name one family member.",
    "أريد شايًا. هذه أمي.",
  ],
  20: [
    "At school",
    "أين سارة؟ هي في الغرفة الكبيرة. تقرأ كتابًا وتكتب رسالة.",
    "What two things is Sara doing?",
    "Reading a book and writing a letter in the big room.",
    "Say where you are and what you are doing.",
    "أنا في البيت. أقرأ كتابًا.",
  ],
  24: [
    "Finding a place",
    "اليوم حار جدًا. أريد ماء. هل السوق قريب من البنك؟ نعم، السوق قريب.",
    "Why does the speaker want water? What is nearby?",
    "It is very hot. The market is close to the bank.",
    "Ask someone to repeat the directions slowly.",
    "أعد ببطء من فضلك.",
  ],
  31: [
    "A new colleague",
    "أنا طبيبة من مصر. أحب عملي، لكنني متعبة اليوم. وأنت، من أين أنت؟",
    "What is her job and how does she feel?",
    "She is a doctor and feels tired today.",
    "Give your country, occupation and one thing you like.",
    "أنا من الهند. أنا مهندس وأحب القراءة.",
  ],
  37: [
    "A change of schedule",
    "أستيقظ كل يوم في السادسة. يوم الجمعة أستيقظ في الثامنة. أبدأ العمل في التاسعة.",
    "How does Friday differ from the usual routine?",
    "The speaker wakes up at eight instead of six.",
    "Describe a weekday and a weekend morning using two times.",
    "أستيقظ في السابعة. يوم السبت أستيقظ في التاسعة.",
  ],
  44: [
    "Changing plans",
    "لم أذهب إلى العمل أمس لأنني كنت مريضًا. اليوم أعمل في البيت وسأذهب إلى المكتب غدًا.",
    "Where is the speaker working today and why was yesterday different?",
    "At home today. Illness kept him from work yesterday.",
    "Use a negative past verb and make a plan for tomorrow.",
    "لم أسافر أمس. سأسافر غدًا.",
  ],
  52: [
    "A hotel arrival",
    "عندي حجز لليلتين. جئت بالقطار وأريد أن أشتري بعض الفاكهة. أين السوق؟ انعطف يسارًا بعد الفندق.",
    "How long is the reservation and where should the visitor turn?",
    "Two nights. Turn left after the hotel.",
    "Ask for one kilo of a fruit and ask its price.",
    "أريد كيلو من الموز. بكم الموز؟",
  ],
  58: [
    "An invitation",
    "عندي اجتماع في العاشرة. بعد العمل سأذهب إلى الحديقة مع أختي. هل تريد أن تأتي معنا؟",
    "What is planned after work and who is coming?",
    "A trip to the park with the speaker’s sister.",
    "Accept or decline. Explain your availability.",
    "آسف، لا أستطيع أن آتي اليوم لأنني مريض.",
  ],
  65: [
    "Rescheduling by phone",
    "آسفة على التأخير. المطعم الجديد أبعد من المطعم القديم. هل نلتقي غدًا في السابعة؟ أرسل لي العنوان من فضلك.",
    "Which restaurant is farther away? What two things does the caller want?",
    "The new one. She suggests meeting tomorrow at seven and asks for the address.",
    "Reply to the apology, propose a different time, and promise to send the address. Then retell the call from memory.",
    "لا بأس. ما رأيك في الثامنة؟ سأرسل لك العنوان الآن.",
  ],
};
export function Checkpoint({ day }: { day: number }) {
  const [show, setShow] = useState(false);
  const scene = scenes[day];
  if (!scene) return null;
  const [title, passage, question, answer, reply, model] = scene;
  return (
    <details className="rounded-xl border p-4 text-left">
      <summary className="cursor-pointer font-semibold">
        Conversation check · {title}
      </summary>
      <div className="mt-4 space-y-4">
        <div className="flex items-center gap-3">
          <SpeakButton text={passage} label="Listen to the scene" />
          <SpeakButton text={passage} slow label="Listen to the scene" />
          Listen first, then answer aloud.
        </div>
        <details>
          <summary className="cursor-pointer">Read the Arabic</summary>
          <ArabicText
            text={passage}
            size="lg"
            className="min-w-0 [overflow-wrap:anywhere]"
          />
        </details>
        <p>{question}</p>
        <p className="font-medium">{reply}</p>
        <Button
          variant="outline"
          onClick={() => setShow(!show)}
          aria-expanded={show}
        >
          {show ? "Hide answers" : "Compare my response"}
        </Button>
        {show && (
          <div className="bg-muted space-y-2 rounded-lg p-4">
            <p>{answer}</p>
            <p className="text-sm">One possible reply</p>
            <div className="flex items-center gap-3">
              <SpeakButton text={model} />
              <ArabicText
                text={model}
                size="lg"
                className="min-w-0 [overflow-wrap:anywhere]"
              />
            </div>
            <p className="text-sm">
              Hide the answers and repeat the exchange using your own details.
            </p>
          </div>
        )}
      </div>
    </details>
  );
}
