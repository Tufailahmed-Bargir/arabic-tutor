import { Library } from "@/features/subjects/library";
export const metadata = {
  title: "My subjects",
  description:
    "Continue Arabic lessons and study machine learning and deep learning with Prathosh A P.",
};
export default function Subjects() {
  return (
    <>
      <h1 className="mb-7 font-serif text-4xl tracking-tight sm:text-5xl">
        My subjects
      </h1>
      <Library />
    </>
  );
}
