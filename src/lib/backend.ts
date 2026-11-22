// Foundable's data SDK: this website's database client for code that runs in the browser, which Foundable writes for the
// website's own database. Import `backend` from "@/lib/backend" wherever a page reads or saves; change nothing here.
import { createClient } from "@supabase/supabase-js";

export const backend = createClient("https://qxzpeoihjkkclyboqest.supabase.co", "sb_publishable_otdM4zMVDG7TuF6goaNkSg_54vt3Fi3");
