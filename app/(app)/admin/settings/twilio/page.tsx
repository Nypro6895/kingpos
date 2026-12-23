import { withExperiencePage } from "@/components/experience-page";
import {redirect} from "next/navigation"; function Page(){redirect("/admin/system#messaging");}

export default withExperiencePage(Page, { admin: true });
