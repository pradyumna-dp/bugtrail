// Prints the example project's issues, read through the API of the running local Worker.
const { BUGTRAIL_PROJECT_ID, BUGTRAIL_READ_KEY } = process.env;
const response = await fetch(
  `http://localhost:8787/api/v1/projects/${BUGTRAIL_PROJECT_ID}/issues`,
  { headers: { authorization: `Bearer ${BUGTRAIL_READ_KEY}` } },
);
console.log(JSON.stringify(await response.json(), null, 2));
