import { notFound } from "next/navigation";
import { courses, findCourse, instructor } from "@/features/subjects/catalog";
import { Player } from "@/features/subjects/player";
type Props = PageProps<"/subjects/[slug]">;
export function generateStaticParams() {
  return courses.map(({ slug }) => ({ slug }));
}
async function resolveCourse(params: Props["params"]) {
  return findCourse((await params).slug) ?? notFound();
}
export async function generateMetadata({ params }: Props) {
  const c = await resolveCourse(params);
  return {
    title: c.title + " · " + c.source,
    description: c.title + " with " + instructor + " · " + c.source,
  };
}
export default async function CoursePage({ params }: Props) {
  const c = await resolveCourse(params);
  return <Player course={c} />;
}
