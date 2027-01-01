# AWS Lambda, Google Cloud and Azure Functions

Bugtrail runs as a function on each of the three clouds: nothing to look after, and nearly nothing to pay while few errors
arrive. For Cloudflare, see [Get started](start.md).

|                            | AWS Lambda                                                                           | Google Cloud Functions                                                                           | Azure Functions                                                                                |
| -------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Files to copy              | [aws-lambda](https://github.com/pradyumna-dp/bugtrail/tree/main/examples/aws-lambda) | [google-functions](https://github.com/pradyumna-dp/bugtrail/tree/main/examples/google-functions) | [azure-functions](https://github.com/pradyumna-dp/bugtrail/tree/main/examples/azure-functions) |
| While the database is down | Errors wait in SQS for about a day                                                   | Errors are lost                                                                                  | Errors are lost                                                                                |
| Hourly cleanup             | In the template                                                                      | You add it to Cloud Scheduler                                                                    | In the code                                                                                    |

> [!NOTE]
> These are new. Our tests play the events of each cloud, and we have not run the examples on real accounts yet. Please
> [tell us](https://github.com/pradyumna-dp/bugtrail/issues) what goes wrong.

## First, a database

All three need a Postgres database that the function can reach, such as Neon, Supabase, Amazon RDS, Cloud SQL or Azure
Database. MySQL and Turso work too, with [their packages](databases.md). Choose the same region as for the function.

A flood of errors can start many copies of a function, each with connections of its own. Neon and Supabase have an address with
**pooling**, which is the better one here.

Copy the folder of your cloud to a place of its own, and in it create a file `.env`. Git leaves it out:

```text
BUGTRAIL_DATABASE_URL=postgres://user:password@host:5432/database
```

Then install the packages, and add the tables and your login to the database, from your computer:

```sh
npm install
npx bugtrail migrate
npx bugtrail user invite you@example.com --owner
```

The last command prints a link for `localhost`. Put the address of your function in its place once you have it.

You also need a long random text that encrypts your alerts. `npx bugtrail secret` makes one. Keep it.

## AWS Lambda

You need the [AWS command line](https://aws.amazon.com/cli/), logged in, and an S3 bucket for the code.

```sh
npm install --omit=dev
aws cloudformation package --template-file template.yaml --s3-bucket YOUR_BUCKET --output-template-file packaged.yaml
aws cloudformation deploy --template-file packaged.yaml --stack-name bugtrail --capabilities CAPABILITY_IAM \
  --parameter-overrides DatabaseUrl='postgres://…' Secret='…'
aws cloudformation describe-stacks --stack-name bugtrail --query 'Stacks[0].Outputs'
```

The last command shows the address. One function does everything: it answers requests, stores what waits in the SQS queue, and
cleans up every hour.

A function behind API Gateway or a load balancer works the same. If you put it behind a domain with CloudFront, pass
`publicUrl: 'https://errors.example.com'` to `toLambdaHandler`, or logins can fail.

## Google Cloud Functions

You need the [gcloud command line](https://cloud.google.com/sdk/docs/install), logged in, with a project.

```sh
gcloud functions deploy bugtrail --gen2 --runtime=nodejs22 --region=europe-west1 --source=. \
  --entry-point=bugtrail --trigger-http --allow-unauthenticated --env-vars-file=settings.yaml
gcloud functions deploy bugtrail-cleanup --gen2 --runtime=nodejs22 --region=europe-west1 --source=. \
  --entry-point=cleanup --trigger-http --no-allow-unauthenticated --env-vars-file=settings.yaml
```

`settings.yaml` holds the two values, and is as secret as `.env`. Better still, keep them in Secret Manager and use
`--set-secrets`.

```yaml
BUGTRAIL_DATABASE_URL: postgres://…
BUGTRAIL_SECRET: …
```

Then have [Cloud Scheduler](https://cloud.google.com/scheduler/docs/http-target-auth) call `bugtrail-cleanup` every hour, with a
service account that may invoke it. Without this, nothing is ever deleted.

Cloud Run can run [the Docker image](server.md#the-image) instead.

## Azure Functions

You need the [Azure command line](https://learn.microsoft.com/cli/azure/) and the
[Functions tools](https://learn.microsoft.com/azure/azure-functions/functions-run-local), logged in, and a function app for
Node.js 22.

```sh
az functionapp config appsettings set --name YOUR_APP --resource-group YOUR_GROUP --settings \
  AzureWebJobsDisableHomepage=true BUGTRAIL_DATABASE_URL='postgres://…' BUGTRAIL_SECRET='…'
npm install --omit=dev
func azure functionapp publish YOUR_APP
```

`AzureWebJobsDisableHomepage` lets the dashboard take the place of Azure's own first page.

## Good to know

- **Answers take a little longer** than on a server, because a function stores errors before it answers. The SDKs send in the
  background, so your app does not wait. On AWS the queue takes that time away.
- **The rate limit** counts in each copy of the function on its own, so together they let more through. The daily quota of a
  project is exact.
- **The `bugtrail` commands** run on your computer, in the folder with the file `.env`.
- **To upgrade,** raise the version of the `bugtrail-*` packages, run `npm install` and `npx bugtrail migrate`, and deploy again.
